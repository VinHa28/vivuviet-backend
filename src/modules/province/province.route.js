import { Router } from "express";
import { getProvinceByCode, getProvinces } from "./province.controller.js";

const router = Router();

router.get("/", getProvinces);
router.get("/:code", getProvinceByCode);

export default router;
