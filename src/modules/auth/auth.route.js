import { Router } from "express";
import { login, getCurrentUser, registerPartner } from "./auth.controller.js";
import { protect } from "../../middlewares/authMiddleware.js";
import { validatePartnerRequest } from "../../middlewares/validationMiddleware.js";

const router = Router();

router.post("/register-partner", validatePartnerRequest, registerPartner);
router.post("/login", login);
router.get("/me", protect, getCurrentUser);

export default router;
