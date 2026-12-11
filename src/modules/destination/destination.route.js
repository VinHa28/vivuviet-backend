import { Router } from "express";
import { getDestinationBySlug, getPublishedDestinations } from "./destination.controller.js";

const router = Router();

router.get("/", getPublishedDestinations);

router.get("/:slug", getDestinationBySlug);

export default router;
