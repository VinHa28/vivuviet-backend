/**
 * Tách "tỉnh" và "điểm đến".
 *
 * Trước đây collection `destinations` thực chất chứa tỉnh/thành, post trỏ tới nó qua
 * `destinationId`, service qua `destination`. Script này:
 *   1. đổi tên collection `destinations` -> `provinces` (giữ nguyên _id nên mọi tham chiếu vẫn đúng)
 *   2. đổi field `posts.destinationId` -> `posts.province`, `services.destination` -> `services.province`
 *   3. bổ sung các tỉnh còn thiếu trong danh sách 34 tỉnh (không ghi đè dữ liệu admin đã sửa)
 *   4. tạo index (code unique cho tỉnh, slug unique cho điểm đến)
 *   5. (tuỳ chọn --seed-samples) tạo 4 điểm đến mẫu ở trạng thái draft
 *
 * Chạy lại nhiều lần vẫn an toàn. Mặc định chỉ in ra sẽ làm gì (dry-run).
 *
 *   NODE_ENV=development node src/scripts/migrate-province-destination.js            # dry-run
 *   NODE_ENV=development node src/scripts/migrate-province-destination.js --apply    # ghi thật
 *   ... --apply --seed-samples
 *
 * Với production: BACKUP trước (mongodump), chạy dry-run, đọc kỹ output rồi mới --apply.
 */
import "../config/env.js";
import mongoose from "mongoose";
import Province from "../modules/province/province.model.js";
import Destination from "../modules/destination/destination.model.js";
import { PROVINCES, SAMPLE_DESTINATIONS } from "./data/provinces.js";

const APPLY = process.argv.includes("--apply");
const SEED_SAMPLES = process.argv.includes("--seed-samples");
// Giống src/config/db.js; MONGO_DB_NAME chỉ để chạy thử trên DB tạm
const DB_NAME = process.env.MONGO_DB_NAME || "vivuviet";

const log = (...args) => console.log(APPLY ? "  ✔" : "  •", ...args);

function describeTarget(uri) {
  try {
    const u = new URL(uri);
    return `${u.protocol}//${u.host}/${DB_NAME}`;
  } catch {
    return `(không đọc được MONGO_URI)/${DB_NAME}`;
  }
}

async function collectionExists(db, name) {
  return (await db.listCollections({ name }, { nameOnly: true }).toArray()).length > 0;
}

/** Collection `destinations` còn ở dạng cũ (chứa tỉnh): có `code`, không có `slug`. */
async function isLegacyDestinations(db) {
  const col = db.collection("destinations");
  const total = await col.countDocuments();
  if (total === 0) return false;
  const legacy = await col.countDocuments({ code: { $exists: true }, slug: { $exists: false } });
  if (legacy === 0) return false; // đã là điểm đến dạng mới
  if (legacy !== total) {
    throw new Error(
      `Collection "destinations" lẫn dữ liệu cũ (${legacy}) và mới (${total - legacy}). Dừng lại để kiểm tra tay.`,
    );
  }
  return true;
}

async function step1RenameCollection(db) {
  console.log("\n[1] Collection destinations -> provinces");
  const hasProvinces = await collectionExists(db, "provinces");
  const hasDestinations = await collectionExists(db, "destinations");
  const legacy = hasDestinations && (await isLegacyDestinations(db));

  if (!legacy) {
    log("không cần đổi tên (đã migrate hoặc DB mới)");
    return "provinces";
  }
  if (hasProvinces && (await db.collection("provinces").countDocuments()) > 0) {
    throw new Error(
      'Có cả "provinces" (đã có dữ liệu) lẫn "destinations" dạng cũ. Dừng lại để kiểm tra tay.',
    );
  }

  const count = await db.collection("destinations").countDocuments();
  log(`đổi tên collection "destinations" (${count} tỉnh) thành "provinces"`);
  if (!APPLY) return "destinations"; // dry-run: dữ liệu tỉnh vẫn đang nằm ở collection cũ

  if (hasProvinces) await db.collection("provinces").drop(); // rỗng, do Mongoose tự tạo
  await db.collection("destinations").rename("provinces");
  return "provinces";
}

async function step2RenameFields(db) {
  console.log("\n[2] Đổi field tham chiếu sang `province`");

  const posts = db.collection("posts");
  const postFilter = { destinationId: { $exists: true }, province: { $exists: false } };
  const postCount = await posts.countDocuments(postFilter);
  log(`posts.destinationId -> posts.province: ${postCount} bài`);
  if (APPLY && postCount) await posts.updateMany(postFilter, { $rename: { destinationId: "province" } });

  // Bài có cả hai field (không nên xảy ra) -> bỏ field cũ
  const leftover = await posts.countDocuments({ destinationId: { $exists: true }, province: { $exists: true } });
  if (leftover) {
    log(`xoá field destinationId thừa ở ${leftover} bài`);
    if (APPLY) await posts.updateMany({ destinationId: { $exists: true } }, { $unset: { destinationId: "" } });
  }

  // Service cũ: `destination` chứa id tỉnh, chưa có `province`.
  // Service mới có `province` nên không bị đụng tới.
  const services = db.collection("services");
  const serviceFilter = { destination: { $exists: true }, province: { $exists: false } };
  const serviceCount = await services.countDocuments(serviceFilter);
  log(`services.destination -> services.province: ${serviceCount} dịch vụ`);
  if (APPLY && serviceCount) {
    await services.updateMany(serviceFilter, { $rename: { destination: "province" } });
  }

  const postsWithoutProvince = await posts.countDocuments({
    province: { $exists: false },
    destinationId: { $exists: false },
  });
  if (postsWithoutProvince) {
    console.log(`  ! ${postsWithoutProvince} bài chưa gắn tỉnh (dữ liệu cũ) — admin nên gán lại.`);
  }
}

async function step3UpsertProvinces(db, provinceCollection) {
  console.log("\n[3] Bổ sung danh sách 34 tỉnh");
  const col = db.collection(provinceCollection);

  const dupes = await col
    .aggregate([{ $group: { _id: "$code", n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }])
    .toArray();
  if (dupes.length) {
    throw new Error(`Trùng mã tỉnh: ${dupes.map((d) => d._id).join(", ")}. Sửa tay trước khi chạy.`);
  }

  const existing = new Set((await col.find({}, { projection: { code: 1 } }).toArray()).map((p) => p.code));
  const missing = PROVINCES.filter((p) => !existing.has(p.code));
  const known = new Set(PROVINCES.map((p) => p.code));
  const extra = [...existing].filter((c) => !known.has(c));

  log(`đã có ${existing.size} tỉnh, thêm mới ${missing.length}${missing.length ? `: ${missing.map((p) => p.code).join(", ")}` : ""}`);
  if (extra.length) {
    console.log(`  ! mã tỉnh không có trong danh sách 34 tỉnh (giữ nguyên, không xoá): ${extra.join(", ")}`);
  }

  // Điền mô tả cho tỉnh cũ chưa có mô tả; không ghi đè nội dung admin đã nhập.
  const noDesc = PROVINCES.filter((p) => existing.has(p.code));
  const emptyDescCount = await col.countDocuments({
    code: { $in: noDesc.map((p) => p.code) },
    $or: [{ shortDescription: { $exists: false } }, { shortDescription: null }, { shortDescription: "" }],
  });
  if (emptyDescCount) log(`điền mô tả ngắn cho ${emptyDescCount} tỉnh đang trống mô tả`);

  if (!APPLY) return;

  const now = new Date();
  for (const p of missing) {
    await col.updateOne(
      { code: p.code },
      {
        $setOnInsert: {
          code: p.code,
          name: p.name,
          shortDescription: p.shortDescription,
          gallery: [],
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
      },
      { upsert: true },
    );
  }
  for (const p of noDesc) {
    await col.updateOne(
      {
        code: p.code,
        $or: [{ shortDescription: { $exists: false } }, { shortDescription: null }, { shortDescription: "" }],
      },
      { $set: { shortDescription: p.shortDescription } },
    );
  }
}

async function step4Indexes() {
  console.log("\n[4] Tạo index");
  log("provinces.code (unique), destinations.slug (unique), destinations.province");
  if (!APPLY) return;
  // createIndexes chỉ thêm index còn thiếu, không xoá index có sẵn trên DB
  await Province.createIndexes();
  await Destination.createIndexes();
}

async function step5SeedSamples() {
  if (!SEED_SAMPLES) return;
  console.log("\n[5] Điểm đến mẫu (draft)");
  for (const d of SAMPLE_DESTINATIONS) {
    const province = APPLY ? await Province.findOne({ code: d.provinceCode }).select("_id") : true;
    if (!province) {
      console.log(`  ! bỏ qua ${d.slug}: không thấy tỉnh ${d.provinceCode}`);
      continue;
    }
    const exists = await Destination.exists({ slug: d.slug });
    log(`${d.slug} (${d.provinceCode})${exists ? " — đã có, giữ nguyên" : ""}`);
    if (!APPLY || exists) continue;
    await Destination.create({
      province: province._id,
      slug: d.slug,
      name: d.name,
      shortDescription: d.shortDescription,
      status: "draft",
    });
  }
}

async function main() {
  if (!process.env.MONGO_URI) throw new Error("Thiếu MONGO_URI");
  console.log(`DB: ${describeTarget(process.env.MONGO_URI)}`);
  console.log(APPLY ? "Chế độ: GHI THẬT (--apply)" : "Chế độ: dry-run (thêm --apply để ghi)");

  await mongoose.connect(process.env.MONGO_URI, {
    dbName: DB_NAME,
    autoIndex: false, // index tạo ở bước 4, sau khi đã đổi tên collection
    autoCreate: false, // không để Mongoose tự tạo collection rỗng (dry-run phải không ghi gì)
  });
  const db = mongoose.connection.db;

  const provinceCollection = await step1RenameCollection(db);
  await step2RenameFields(db);
  await step3UpsertProvinces(db, provinceCollection);
  await step4Indexes();
  await step5SeedSamples();

  console.log(APPLY ? "\nXong." : "\nDry-run xong, chưa ghi gì. Chạy lại với --apply để áp dụng.");
}

main()
  .catch((err) => {
    console.error("\n✖", err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
