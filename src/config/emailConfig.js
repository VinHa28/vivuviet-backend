import nodemailer from "nodemailer";

// Render (gói free) chặn cổng SMTP, nên production gửi qua API HTTP của Brevo.
// Không có BREVO_API_KEY thì dùng Gmail SMTP (chạy ở máy).
const BREVO_API = "https://api.brevo.com/v3";
const SENDER_NAME = "VivuViet Admin";

export const emailProvider = () => (process.env.BREVO_API_KEY ? "brevo" : "smtp");

let smtpTransporter;
const getSmtpTransporter = () => {
  smtpTransporter ??= nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    // Mặc định chờ tới 2 phút; cổng bị chặn thì nút duyệt sẽ treo theo.
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
    auth: {
      user: process.env.EMAIL_USER,
      pass: process.env.EMAIL_PASS,
    },
  });
  return smtpTransporter;
};

const brevoFetch = async (path, options = {}) => {
  const res = await fetch(`${BREVO_API}${path}`, {
    ...options,
    headers: {
      "api-key": process.env.BREVO_API_KEY,
      accept: "application/json",
      "content-type": "application/json",
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    throw new Error(`Brevo ${res.status}: ${detail}`);
  }
  return res.json();
};

// Kiểm tra cấu hình lúc khởi động; ném lỗi nếu chưa gửi được.
export const verifyEmailSetup = async () => {
  if (!process.env.EMAIL_USER) throw new Error("Chưa cấu hình EMAIL_USER");
  if (emailProvider() === "brevo") {
    await brevoFetch("/account");
  } else {
    await getSmtpTransporter().verify();
  }
  return emailProvider();
};

export const sendMail = async ({ to, subject, html }) => {
  const senderEmail = process.env.EMAIL_USER;
  if (!senderEmail) throw new Error("Chưa cấu hình EMAIL_USER");

  if (emailProvider() === "brevo") {
    return brevoFetch("/smtp/email", {
      method: "POST",
      body: JSON.stringify({
        sender: { name: SENDER_NAME, email: senderEmail },
        to: [{ email: to }],
        subject,
        htmlContent: html,
      }),
    });
  }

  return getSmtpTransporter().sendMail({
    from: `"${SENDER_NAME}" <${senderEmail}>`,
    to,
    subject,
    html,
  });
};
