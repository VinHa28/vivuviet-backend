import { Router } from "express";
import { getDestinationBySlug, getPublishedDestinations } from "./destination.controller.js";
import { legacyGetActiveProvinces, legacyGetProvinceContent } from "../province/province.controller.js";

const router = Router();

router.get("/", getPublishedDestinations);

// Legacy (frontend cũ, ý nghĩa "tỉnh") — xoá sau khi frontend mới deploy.
// Khai báo trước /:slug để không bị nuốt.
router.get("/active", legacyGetActiveProvinces);
router.get("/list", legacyGetActiveProvinces);
router.get("/:code/posts", legacyGetProvinceContent);

router.get("/:slug", getDestinationBySlug);

export default router;
