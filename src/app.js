import express from "express";
import cors from "cors";
import multer from "multer";
import routes from "./routes/index.js";

const app = express();

// --- Tối ưu CORS ---
// Admin đã gộp vào frontend (/admin) nên chỉ cần origin của frontend.
const allowedOrigins = process.env.CORS_ALLOWED_ORIGINS
  ? process.env.CORS_ALLOWED_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean)
  : ["http://localhost:3000"];

app.use(
  cors({
    origin: (origin, callback) => {
      // Cho phép requests không origin (Postman) hoặc trong whitelist
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`CORS Error: Origin ${origin} not allowed`));
      }
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);

// --- Middleware ---
app.use(express.json());
app.use(express.urlencoded({ extended: true })); // Thêm cái này để xử lý form data truyền thống

// --- Routes ---
app.use("/api", routes);

app.get("/", (req, res) => {
  res.status(200).json({ message: "API is running...", status: "OK" });
});

// Route không tồn tại -> 404 JSON thay vì trang HTML mặc định của Express
app.use((req, res) => {
  res.status(404).json({ success: false, message: `Không tìm thấy ${req.method} ${req.originalUrl}` });
});

// --- Error Handling Middleware (Quan trọng để app không bị crash) ---
app.use((err, req, res, next) => {
  // Lỗi upload (file quá lớn, sai field...) là lỗi phía client
  if (err instanceof multer.MulterError) {
    const message =
      err.code === "LIMIT_FILE_SIZE"
        ? "Ảnh vượt quá dung lượng cho phép (3MB)"
        : `Lỗi tải tệp: ${err.message}`;
    return res.status(400).json({ success: false, message });
  }
  if (err.message === "Chỉ cho phép tải lên hình ảnh!") {
    return res.status(400).json({ success: false, message: err.message });
  }
  // Body JSON sai cú pháp
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ success: false, message: "JSON không hợp lệ" });
  }
  if (err.message?.startsWith("CORS Error")) {
    return res.status(403).json({ success: false, message: err.message });
  }

  const statusCode = err.statusCode || 500;
  if (statusCode >= 500) console.error("Unhandled error:", err);
  res.status(statusCode).json({
    success: false,
    message: err.message || "Internal Server Error",
  });
});

export default app;
