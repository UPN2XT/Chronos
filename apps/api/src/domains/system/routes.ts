import mongoose from "mongoose";
import { Router } from "express";

export const systemRouter = Router();

systemRouter.get("/health", (_request, response) => {
  response.json({ status: "ok" });
});

/** Load balancers use this to hold traffic until the database answers. */
systemRouter.get("/ready", async (_request, response) => {
  try {
    await mongoose.connection.db!.admin().ping();
    response.json({ status: "ready" });
  } catch {
    response.status(503).json({ status: "unavailable" });
  }
});
