import { existsSync } from "node:fs";
import path from "node:path";
import express, { type Express } from "express";

const defaultDirectory = path.resolve(import.meta.dirname, "../../../web/dist");

/**
 * Serves the built client from the API process, so one container and one origin run the
 * whole app. Does nothing in development, where Vite serves the client.
 */
export function serveWebClient(app: Express, directory = defaultDirectory) {
  const index = path.join(directory, "index.html");
  if (!existsSync(index)) return false;

  // Vite puts a content hash in every asset name, so those files never change.
  app.use(
    "/assets",
    express.static(path.join(directory, "assets"), { immutable: true, maxAge: "1y", index: false }),
  );
  app.use(express.static(directory, { index: false, maxAge: "1h" }));
  app.use((req, res, next) => {
    // A missing file must be a 404; only page addresses belong to the client router.
    if (!["GET", "HEAD"].includes(req.method) || path.extname(req.path)) return next();
    res.set("Cache-Control", "no-cache").sendFile(index);
  });
  return true;
}
