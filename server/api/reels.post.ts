// Cloudflare Worker backend equivalent of the legacy SolidStart
// src/routes/api/reels.ts POST handler. Keeps the same request/response shape.
import { defineEventHandler, readRawBody, setResponseStatus } from "h3";

import { instagramGetUrl } from "../../utils/instaql";

async function fetchVid(url: string): Promise<Blob> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`);
  }
  return await response.blob();
}

export default defineEventHandler(async (event) => {
  let url: string | undefined;
  try {
    // The existing client posts a JSON string without a JSON content-type,
    // so parse the raw body rather than relying on h3 content-type sniffing.
    const raw = await readRawBody(event);
    ({ url } = JSON.parse(raw || "{}"));
  } catch {
    setResponseStatus(event, 400);
    return { error: "Invalid request body" };
  }

  if (!url || !url.includes("instagram.com")) {
    setResponseStatus(event, 400);
    return { error: "Invalid Instagram URL" };
  }

  try {
    const result = await instagramGetUrl(url);
    if (!result.url_list || result.url_list.length === 0) {
      throw new Error("No media URLs found");
    }

    const vidData = {
      url: result.url_list[0],
      thumbnail: result.media_details[0].thumbnail || null,
    };
    const blob = await fetchVid(vidData.url);
    const arrayBuffer = await blob.arrayBuffer();
    const base64Blob = Buffer.from(arrayBuffer).toString("base64");

    return {
      video: {
        url: vidData.url,
        thumbnail: vidData.thumbnail,
        blob: {
          type: blob.type,
          size: blob.size,
          base64: base64Blob,
        },
      },
    };
  } catch (error: any) {
    console.error("Error:", error);
    setResponseStatus(event, 500);
    return { error: error?.message || error?.error || "Failed to fetch media" };
  }
});
