// Kiểm "đưa Excel lên là web tự cập nhật" (31/12/2026): máy chủ thật, DB tạm, file Excel giả.
// Đáp số viết tay, không dùng hàm của bản đang kiểm. A = từng ô; B1..B14 = thêm, sửa, hoàn tác, khóa sổ, mất cột, đứt mạng.
// Chạy: node src/tests/excelSync20261231.test.mjs (DAI=1 để in cả mục đạt)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import * as XLSX from "xlsx";
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "xl-"));
process.env.NODE_ENV = "test";
Object.assign(process.env, { DB_PATH: path.join(temp, "x.db"), GROUP_ALLOCATIONS_PATH: path.join(temp, "g.json"), EXCEL_PATH: path.join(temp, "k.xlsx"), JWT_SECRET: randomBytes(48).toString("hex"), SUPABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "", SUPABASE_SECRET_KEY: "" });
new DatabaseSync(process.env.DB_PATH).close();
const log = console.log;
console.log = () => {
};
const { default: app } = await import("../index.js"), { db } = await import("../db/database.js"), { default: bcrypt } = await import("bcryptjs"), D = await import("../services/directorData.service.js"), M = await import("../services/excelMonthService.js"), { ExcelImportService: E } = await import("../services/excelImportService.js");
const mk = randomBytes(12).toString("base64url"), now = (/* @__PURE__ */ new Date()).toISOString();
for (const [n, r] of [["gd_thu", "DIRECTOR"], ["kt_thu", "ACCOUNTANT"], ["tk_thu", "SECRETARY"], ["kv_thu", "AREA_MANAGER"]]) db.prepare("INSERT INTO users(id,username,password_hash,full_name,role,area_id,is_active,created_at,updated_at) VALUES(?,?,?,?,?,?,1,?,?)").run(n, n, bcrypt.hashSync(mk, 4), n, r, r === "AREA_MANAGER" ? "KV" : null, now, now);
const user = { id: "gd_thu", userId: "gd_thu", username: "gd_thu", role: "DIRECTOR" };
let hong = 0, dat = 0;
const ok = (t, d, x = "") => {
  d ? dat++ : hong++;
  if (!d || process.env.DAI) log(`${d ? "DAT " : "HONG"} ${t}${x !== "" ? " | " + JSON.stringify(x)?.slice(0, 700) : ""}`);
};
const nhom = async (t, f) => {
  const a = hong;
  try {
    await f();
  } catch (e) {
    ok(t + " (văng lỗi)", false, e.stack?.split("\n").slice(0, 4).join(" "));
  }
  log(`-- ${t}: ${hong === a ? "đạt" : "CÓ LỖI"}`);
};
const H = ["STT", "NGÀY", "CHỦ HÀNG", "TUYẾN", "SỐ CONT", "BKS", "LOẠI", "DẦU", "TIỀN ĐƯỜNG", "NX NGOÀI", "PHÁT SINH", "CƯỚC RA", "CƯỚC VÀO", "ĐÃ TT", "TƯƠI", "GHI CHÚ", "NÂNG HẠ"];
const dong = (i, m, d = {}) => ({ STT: i, "NGÀY": `${String(i % 27 + 1).padStart(2, "0")}/${m}/2026`, "CHỦ HÀNG": "KHÁCH " + "ABCDE"[i % 5], "TUYẾN": i % 2 ? "HP - HN" : "HP - BN", "SỐ CONT": "ABCU" + (m * 1e5 + i + 1e6), BKS: "15C-111.1" + i % 3, "LOẠI": "40HC", "DẦU": 100, "TIỀN ĐƯỜNG": 5e5, "CƯỚC VÀO": 5e6 + i * 1e5, "TƯƠI": "CN 30 NGÀY", ...d });
const sheet = (ds2, tieu = H, them) => {
  const s = XLSX.utils.aoa_to_sheet([tieu, ...ds2.map((o) => tieu.map((h) => o[h] ?? null))]);
  them?.(s);
  return s;
}, wb = (o) => {
  const w = XLSX.utils.book_new();
  for (const [n, s] of Object.entries(o)) XLSX.utils.book_append_sheet(w, s, n);
  return XLSX.write(w, { type: "buffer", bookType: "xlsx" });
};
await nhom("A. kiểm từng ô", async () => {
  const doc = (d, them, tieu) => {
    const b = wb({ "T11-26": sheet([dong(1, 11, d)], tieu ?? H, them) });
    return E.parseSheetForSync({ buffer: b, filename: "k.xlsx", sheetName: "T11-26" });
  }, tom = (p) => p.rows[0]?.issues?.map((i) => [i.level, i.field, i.cell, i.suggest ?? null]);
  const loi = (t, d, o, goi, them) => {
    const p = doc(d, them), i = p.rows[0]?.issues?.find((x) => x.level === "LOI" && x.cell === o);
    ok(`A lỗi: ${t} ở ${o}`, !!i && (goi === void 0 || (i.suggest ?? null) === goi) && i.message.includes(o), tom(p));
  }, sach = (t, d, xem, them) => {
    const p = doc(d, them), r = p.rows[0], l = r?.issues?.filter((x) => x.level === "LOI") ?? ["?"];
    ok(`A không lỗi: ${t}`, !l.length && (!xem || xem(r, p)), [tom(p), r && [r.cuoc_goc, r.cuoc_ra, r.toll_fee, r.other_costs, r.notes, r.customer_payment_status, r.subcontractor_payment_status]]);
  };
  loi("LH400", { "TIỀN ĐƯỜNG": "LH400" }, "I2", 4e5);
  loi("1tr2", { "TIỀN ĐƯỜNG": "1tr2" }, "I2", 12e5);
  loi("phát sinh 500k", { "PHÁT SINH": "500k" }, "K2", 5e5);
  loi("LƯU CA 2TR", { "PHÁT SINH": "LƯU CA 2TR" }, "K2", 2e6);
  loi("PS 200 RỬA CONT", { "PHÁT SINH": "PS 200 RỬA CONT" }, "K2");
  loi("500 CA XE", { "PHÁT SINH": "500 CA XE" }, "K2");
  loi("LH450", { "PHÁT SINH": "LH450" }, "K2", 45e4);
  loi("HỖ TRỢ THÊM 500K", { "PHÁT SINH": "HỖ TRỢ THÊM 500K CHO KHÁCH" }, "K2", 5e5);
  loi("cước âm", { "CƯỚC VÀO": -5e6 }, "M2");
  loi("chi phí âm", { "TIỀN ĐƯỜNG": -1 }, "I2");
  loi("cước 5000", { "CƯỚC VÀO": 5e3 }, "M2");
  loi("cước chữ", { "CƯỚC VÀO": "5tr" }, "M2", 5e6);
  loi("dầu chữ", { "DẦU": "CHƯA TT" }, "H2");
  loi("cước ra chữ", { "CƯỚC RA": "LH3TR" }, "L2");
  loi("ngày trống", { "NGÀY": null }, "B2");
  loi("ngày 31/02", { "NGÀY": "31/02/2026" }, "B2");
  loi("ngày tương lai", { "NGÀY": "05/11/2027" }, "B2");
  loi("khách trống", { "CHỦ HÀNG": null }, "C2");
  loi("#REF! ở cước", {}, "M2", void 0, (s) => {
    s.M2 = { t: "e", v: 23, w: "#REF!" };
  });
  loi("#REF! ở phát sinh", {}, "K2", void 0, (s) => {
    s.K2 = { t: "e", v: 23, w: "#REF!" };
  });
  {
    const p = doc({}, (s) => {
      s.M2 = { t: "e", v: 23, w: "#REF!" };
    });
    ok("A #REF! không thành số 23", !(p.rows[0]?.cuoc_goc > 0), p.rows[0]?.cuoc_goc);
  }
  loi("dầu 3.520.800 là tiền gõ nhầm cột", { "DẦU": 3520800 }, "H2");
  {
    const p = doc({ "NGÀY": "14/07/2027" });
    ok("A năm sai thì gợi ý năm của sheet", p.rows[0].issues.some((i) => i.level === "LOI" && i.suggest === "2026-07-14" && i.message.includes("14/07/2026")), p.rows[0].issues);
  }
  {
    const p = E.parseSheetForSync({ buffer: wb({ "T11-26": sheet([dong(1, 11), dong(2, 11), {}], H, (s) => {
      s.M4 = { t: "n", v: 999, f: "SUBTOTAL(9,M2:M3)" };
    }) }), filename: "k.xlsx", sheetName: "T11-26" });
    ok("A dòng SUBTOTAL không thành chuyến", p.rows.length === 2 && !p.file_total, [p.rows.length, p.file_total]);
  }
  {
    const p = doc({ "PHÁT SINH": "LƯU CA" });
    ok("A chữ không có số ở PHÁT SINH chỉ nhắc, không chặn", p.rows[0].issues.some((i) => i.level === "NHAC" && i.field === "other_costs") && !p.rows[0].issues.some((i) => i.level === "LOI"), p.rows[0].issues);
  }
  sach("dòng chuẩn", {}, (r) => !r.issues.length);
  sach("tiền viết 1.500.000", { "TIỀN ĐƯỜNG": "1.500.000" }, (r) => r.toll_fee === 15e5);
  sach("phát sinh chữ LƯU CA", { "PHÁT SINH": "LƯU CA" });
  sach("phát sinh CN 90 NGÀY", { "PHÁT SINH": "CN 90 NGÀY" });
  sach("phát sinh hẹn 22/6", { "PHÁT SINH": "TT 22/6" });
  sach("phát sinh 1 CA XE", { "PHÁT SINH": "1 CA XE" });
  sach("phát sinh số 300000", { "PHÁT SINH": 3e5 }, (r) => r.other_costs === 3e5);
  sach("cước ra ĐÃ TT", { "CƯỚC RA": "ĐÃ TT" }, (r) => r.subcontractor_payment_status === "DA_TT" && !r.subcontractor_cost);
  sach("cước trống", { "CƯỚC VÀO": null }, (r) => r.issues.some((i) => i.level === "NHAC" && i.cell === "M2"));
  sach("không xe", { BKS: null }, (r) => r.issues.some((i) => i.level === "NHAC" && i.cell === "F2"));
  sach("loại cont lạ", { "LOẠI": "FOO" }, (r) => r.issues.some((i) => i.level === "NHAC"));
  sach("cước 60 triệu", { "CƯỚC VÀO": 6e7 }, (r) => r.issues.some((i) => i.level === "NHAC"));
  sach("ĐẪ TT gõ sai dấu", { "ĐÃ TT": "ĐẪ TT" }, (r) => r.customer_payment_status === "DA_TT");
  sach("ĐÃTT dính", { "ĐÃ TT": "ĐÃTT" }, (r) => r.customer_payment_status === "DA_TT");
  sach("ĐÃ TT là chênh lệch", { "CƯỚC RA": 4e6, "ĐÃ TT": 11e5 }, (r) => r.customer_payment_status === "CHUA_TT" && !r.issues.some((i) => i.cell === "N2"));
  sach("ĐÃ TT ghi RỒI", { "ĐÃ TT": "RỒI" }, (r) => r.issues.some((i) => i.level === "NHAC" && i.cell === "N2") && r.customer_payment_status === "CHUA_TT");
  sach("ĐÃ TT ghi THIẾU 300", { "ĐÃ TT": "THIẾU 300" }, (r) => r.issues.some((i) => i.cell === "N2") && r.customer_payment_status !== "DA_TT");
  sach("nâng hạ là phơi", { "NÂNG HẠ": 165e4 }, (r) => !r.lift_on_fee && !r.lift_off_fee && !r.other_costs);
  {
    const p = doc({ "NÂNG HẠ": 165e4 });
    ok("A syncValues phơi 1.650.000", (await import("../utils/excelCheck.js")).syncValues(p.rows[0]).phoi === 165e4, (await import("../utils/excelCheck.js")).syncValues(p.rows[0]));
  }
  {
    const p = doc({}, null, H.map((h) => h === "TIỀN ĐƯỜNG" ? "VÉ CẦU PHÀ" : h));
    const q = E.parseSheetForSync({ buffer: wb({ "T11-26": sheet([{ ...dong(1, 11), "VÉ CẦU PHÀ": 5e5 }], H.map((h) => h === "TIỀN ĐƯỜNG" ? "VÉ CẦU PHÀ" : h)) }), filename: "k.xlsx", sheetName: "T11-26" });
    ok("A cột tiền bị đổi tên thì báo", q.unknown?.some((u) => u.header.includes("VÉ CẦU PHÀ")) && q.rows[0].issues.some((i) => i.cell === "I2"), q.unknown);
  }
  {
    const p = E.parseSheetForSync({ buffer: wb({ "T11-26": sheet([dong(1, 11)], [...H, "CƯỚC VÀO"], (s) => {
      s.R2 = { t: "n", v: 999 };
    }) }), filename: "k.xlsx", sheetName: "T11-26" });
    ok("A hai cột CƯỚC VÀO lấy cột đầu", p.rows[0].cuoc_goc === 51e5 && p.unknown?.some((u) => u.col === "R"), [p.rows[0].cuoc_goc, p.unknown]);
  }
  {
    const p = E.parseSheetForSync({ buffer: wb({ "T11-26": sheet([dong(1, 11), dong(2, 11), { STT: "TỔNG", "CƯỚC VÀO": 9 }]) }), filename: "k.xlsx", sheetName: "T11-26" });
    ok("A dòng TỔNG không thành chuyến, có file_total", p.rows.length === 2 && p.file_total?.value === 9 && p.file_total.cell === "M4", [p.rows.length, p.file_total]);
  }
  {
    const d = dong(1, 11), p = E.parseSheetForSync({ buffer: wb({ "T11-26": sheet([d, { ...d, STT: 2 }]) }), filename: "k.xlsx", sheetName: "T11-26" });
    ok("A hai dòng giống hệt thì nhắc", p.rows[1].issues.some((i) => i.level === "NHAC"), p.rows.map((r) => r.issues.length));
  }
  {
    const w = XLSX.read(wb({ "T1-26": sheet([dong(1, 1)]), "T3-26 ": sheet([dong(1, 3)]), "SỐ LIỆU NĂM": sheet([dong(1, 1)]), "PHƠI": sheet([dong(1, 1)]), "T13-26": sheet([dong(1, 1)]) }), { type: "buffer" }), l = E.listMonthSheets(w);
    ok("A chỉ nhận sheet tháng", JSON.stringify(l.months.map((m) => [m.sheet, m.month])) === '[["T1-26","2026-01"],["T3-26","2026-03"]]' && l.skipped.length === 3, l);
  }
});
const sv = await new Promise((r) => {
  const s = app.listen(0, "127.0.0.1", () => r(s));
}), goc = `http://127.0.0.1:${sv.address().port}`, tk = {};
const api = async (ai, m, u, b) => {
  const f = b instanceof FormData, r = await fetch(goc + "/api/v1" + u, { method: m, headers: { ...f ? {} : { "content-type": "application/json" }, "idempotency-key": randomBytes(8).toString("hex"), ...tk[ai] ? { authorization: "Bearer " + tk[ai] } : {} }, body: f ? b : b && JSON.stringify(b) });
  return { ma: r.status, ...await r.json().catch(() => ({})) };
};
for (const n of ["gd_thu", "kt_thu", "tk_thu", "kv_thu"]) tk[n] = (await api("", "POST", "/auth/login", { username: n, password: mk })).data?.token;
const gui = (ai, b, ten = "KE HOACH.xlsx") => {
  const f = new FormData();
  f.append("file", new Blob([b]), ten);
  return api(ai, "POST", "/excel/sync/preview", f);
}, ap = (ai, p, s, o = {}) => api(ai, "POST", "/excel/sync/apply", { plan_id: p.plan_id, sheet: s, run_id: o.run_id ?? randomUUID(), confirm: false, choices: {}, ...o }), ds = () => {
  M.invalidateExcelMonthCache();
  return D.listEntity("trips").filter((t) => !t.is_cancelled);
}, tong = (k = "cuoc_goc") => ds().reduce((s, t) => s + (t[k] || 0), 0), cont = (c) => ds().find((t) => t.container_number === c), dem = (p, s) => p.sheets.find((x) => x.sheet === s)?.counts, muc = (p, k) => p.items.find((i) => i.key === k);
const BO = ["_version", "updated_at", "raw_data"];
const anh = () => JSON.stringify([ds().map((t) => Object.fromEntries(Object.entries(t).filter(([k, v]) => !BO.includes(k) && v !== null && v !== "" && v !== void 0).map(([k, v]) => [k, typeof v === "boolean" ? +v : v]).sort((a, b) => a[0] < b[0] ? -1 : 1))).sort((a, b) => a.id < b.id ? -1 : 1), db.prepare("SELECT trip_id,customer_name,advance_amount,refunded_amount FROM eir_advances ORDER BY trip_id").all(), db.prepare("SELECT id,json_extract(raw_data,'$.excel_base') b FROM trips ORDER BY id").all()]);
const v10 = Array.from({ length: 12 }, (_, i) => dong(i + 1, 10)), v11 = Array.from({ length: 14 }, (_, i) => dong(i + 1, 11));
// Hợp đồng mục 5: chỉ cột phơi riêng tự tạo khoản khi thêm chuyến.
const Hphoi = H.map(h => h === "NÂNG HẠ" ? "PHƠI" : h);
v10[2]["PHƠI"] = 165e4;
v11[4]["TIỀN ĐƯỜNG"] = "LH400";
v11[5]["ĐÃ TT"] = "ĐÃ TT";
v11[6]["CƯỚC RA"] = 4e6;
v11[6]["NX NGOÀI"] = "NHÀ XE Z";
const sua = (a, f) => {
  const b = a.map((x) => ({ ...x }));
  f(b);
  return b;
}, file = (a, b, them) => wb({ "T10-26": sheet(a, Hphoi), "T11-26": sheet(b, H, them), "BẢNG KÊ CƯỚC": sheet([dong(1, 1)]) });
const f1 = file(v10, v11), C10 = 12 * 5e6 + 78e5, C11 = 14 * 5e6 + 105e5;
let p1, b10, b11, run = randomUUID();
await nhom("B1. lần đầu đưa file", async () => {
  ok("thư ký, quản lý khu, chưa đăng nhập bị chặn", (await gui("tk_thu", f1)).ma === 403 && (await gui("kv_thu", f1)).ma === 403 && (await gui("", f1)).ma === 401);
  ok("file không phải Excel → 400", (await gui("gd_thu", Buffer.from("abc"), "a.xlsx")).ma === 400);
  const r = await gui("kt_thu", f1);
  p1 = r.data;
  ok("kế toán xem được", r.ma === 200 && p1?.plan_id, r.error);
  ok("xem trước không ghi gì", ds().length === 0 && !db.prepare("SELECT COUNT(*) n FROM import_batches").get().n);
  ok("đếm đúng", dem(p1, "T10-26")?.new === 12 && dem(p1, "T11-26")?.new === 13 && dem(p1, "T11-26")?.held === 1, p1.sheets);
  ok("sheet không phải tháng bị bỏ", p1.skipped_sheets.length === 1 && p1.sheets.length === 2);
  const h = p1.items.find((i) => i.kind === "HELD");
  ok("dòng lỗi chỉ đúng ô I6, gợi ý 400.000", h?.key === "T11-26#6" && h.issues.some((i) => i.cell === "I6" && i.suggest === 4e5), h);
  ok("tổng Excel đúng", p1.sheets[0].totals.excel.cuoc_goc === C10 && p1.sheets[1].totals.excel.cuoc_goc === C11 && p1.sheets[0].totals.web.cuoc_goc === 0, p1.sheets.map((s) => s.totals));
  ok("lần đầu không đòi xác nhận", !p1.sheets.some((s) => s.needs_confirm));
  ok("người khác không dùng được bản của mình", [403, 410].includes((await ap("gd_thu", p1, "T10-26")).ma) && ds().length === 0);
  b10 = await ap("kt_thu", p1, "T10-26", { run_id: run });
  b11 = await ap("kt_thu", p1, "T11-26", { run_id: run });
  ok("ghi được hai tháng", b10.ma === 200 && b11.ma === 200 && b10.data.added === 12 && b11.data.added === 13, [b10.error, b11.error, b10.data?.added, b11.data?.added]);
  ok("phơi chuyến mới cộng theo tháng", p1.sheets[0].phoi_new?.amount === 165e4 && p1.sheets[0].phoi_new.count === 1, p1.sheets[0].phoi_new);
  ok("báo khớp", b10.data?.matched && b11.data?.matched, [b10.data?.matched, b11.data?.matched]);
  ok("web có 25 chuyến, tổng đúng", ds().length === 25 && tong() === C10 + C11 - 55e5, [ds().length, tong()]);
  const t = cont("ABCU2000003"), a = db.prepare("SELECT * FROM eir_advances").all();
  ok("PHƠI riêng tạo khoản, không vào chi phí", a.length === 1 && a[0].trip_id === t.id && a[0].advance_amount === 165e4 && !t.lift_on_fee && !t.lift_off_fee && t.direct_cost === 5e5, [a.length, a[0]?.advance_amount, t.direct_cost]);
  const d = cont("ABCU2100006");
  ok("ĐÃ TT thành đã thu, ngày thu để trống", d.customer_payment_status === "DA_TT" && d.received_amount === d.cuoc_goc && !d.customer_paid_date, [d.customer_payment_status, d.received_amount]);
  const l = (await api("gd_thu", "GET", "/excel/batches")).data, x = (l?.batches ?? l)?.filter((b) => b.sync);
  ok("danh sách đợt có sync", x?.length === 2 && x.every((b) => b.sync.run_id === run) && x.reduce((s, b) => s + b.sync.added, 0) === 25, x?.[0]);
});
await nhom("B2. đưa lại y nguyên", async () => {
  const s = anh(), n = db.prepare("SELECT COUNT(*) n FROM import_batches").get().n, p = (await gui("gd_thu", f1)).data;
  ok("không có gì mới", dem(p, "T10-26").same === 12 && dem(p, "T11-26").same === 13 && dem(p, "T11-26").held === 1 && !p.sheets.some((x) => x.counts.new || x.counts.changed || x.counts.conflict || x.counts.missing), p.sheets.map((x) => x.counts));
  for (const k of ["T10-26", "T11-26"]) {
    const r2 = await ap("gd_thu", p, k);
    ok("ghi lại không đổi gì " + k, r2.ma === 200 && !r2.data.added && !r2.data.updated && r2.data.batch_id === null && r2.data.matched, r2.error ?? r2.data);
  }
  ok("dữ liệu y nguyên, không thêm đợt", anh() === s && db.prepare("SELECT COUNT(*) n FROM import_batches").get().n === n);
  const r = await ap("kt_thu", p1, "T10-26");
  ok("gọi lại bản cũ không nhân đôi", ds().length === 25, r.error);
});
let truoc, bSua, v11b;
await nhom("B3. file đã sửa: thêm, sửa, chèn dòng, bỏ dòng", async () => {
  truoc = anh();
  v11b = sua(v11, (a) => {
    a[0]["CƯỚC VÀO"] = 6e6;
    a[1]["ĐÃ TT"] = "ĐÃ TT";
    a[2]["SỐ CONT"] = "ZZZU1234567";
    a[4]["TIỀN ĐƯỜNG"] = 4e5;
    a[5]["CƯỚC VÀO"] = 7e6;
    a[6]["CƯỚC RA"] = 42e5;
    a[7]["PHÁT SINH"] = 3e5;
    a[8]["CHỦ HÀNG"] = "KHÁCH MỚI";
    a.splice(3, 0, dong(20, 11, { STT: null }));
    a.splice(11, 1);
  });
  const bo = v11[10]["SỐ CONT"], p = (await gui("gd_thu", file(v10, v11b))).data;
  ok("đếm: 2 mới, 6 đổi, 1 phải hỏi, 1 thiếu", dem(p, "T11-26").new === 2 && dem(p, "T11-26").changed === 6 && dem(p, "T11-26").missing === 1 && !dem(p, "T11-26").held && dem(p, "T11-26").conflict === 1, [dem(p, "T11-26"), p.items.map((i) => [i.key, i.kind, i.changes?.map((c) => c.field)])]);
  const k = p.items.find((i) => i.changes?.some((c) => c.field === "cuoc_goc" && c.to === 6e6));
  ok("ghi rõ cũ → mới và ô", k?.changes[0].from === 51e5 && k.changes[0].cell === "M2", k);
  bSua = await ap("gd_thu", p, "T11-26");
  ok("ghi được", bSua.ma === 200 && bSua.data.added === 2 && bSua.data.updated === 6, bSua.error ?? bSua.data);
  ok("27 chuyến, chuyến bỏ trong file vẫn còn", ds().length === 27 && !!cont(bo), ds().length);
  ok("cước mới", cont("ABCU2100001").cuoc_goc === 6e6);
  const d = cont("ABCU2100006");
  ok("chuyến đã thu đủ, cước đổi: không tự ghi, phải hỏi", d.cuoc_goc === 56e5 && d.received_amount === 56e5 && d.customer_payment_status === "DA_TT" && bSua.data.items.some((i) => i.conflicts?.some((c) => c.field === "cuoc_goc" && c.excel === 7e6)), [d.cuoc_goc, d.received_amount]);
  ok("thành đã thu, ngày thu để trống", cont("ABCU2100002").received_amount === cont("ABCU2100002").cuoc_goc && !cont("ABCU2100002").customer_paid_date);
  ok("cước ra", cont("ABCU2100007").cuoc_ra === 42e5);
  ok("đổi số cont, không thêm chuyến", !!cont("ZZZU1234567") && !cont("ABCU2100003"));
  ok("chi phí khác và khách mới", cont("ABCU2100008").other_costs === 3e5 && cont("ABCU2100009").customer_name === "KHÁCH MỚI");
  const q = db.prepare("SELECT trip_revenue,total_revenue FROM trips WHERE id=?").get(cont("ABCU2100001").id);
  ok("bảng trips cũng đổi, VAT đúng", q.trip_revenue === 6e6 && q.total_revenue === 648e4, q);
  const p2 = (await gui("gd_thu", file(v10, v11b))).data;
  ok("đưa lại: không còn gì để đổi", dem(p2, "T11-26").same === 13 && dem(p2, "T11-26").conflict === 1 && !dem(p2, "T11-26").changed && !dem(p2, "T11-26").new, dem(p2, "T11-26"));
});
await nhom("B4. hoàn tác", async () => {
  ok("kế toán không hoàn tác được", (await api("kt_thu", "POST", "/excel/sync/undo", { batch_id: bSua.data.batch_id })).ma === 403);
  const t = cont("ABCU2100001");
  D.saveEntity("trips", t.id, { notes_r: "sửa tay" }, t._version, user, "thử");
  const g = anh(), r = await api("gd_thu", "POST", "/excel/sync/undo", { batch_id: bSua.data.batch_id });
  ok("có sửa sau thì chặn 409, không hoàn tác dở", r.ma === 409 && anh() === g, [r.ma, r.error]);
  const h = db.prepare("SELECT id FROM director_history WHERE record_id=? ORDER BY created_at DESC, rowid DESC").get(t.id);
  D.undoChange(h.id, user);
  M.invalidateExcelMonthCache();
  {
    const e = sua(v11b, (a2) => {
      a2[0]["CƯỚC VÀO"] = 61e5;
    }), q = (await gui("gd_thu", file(v10, e))).data, b2 = await ap("gd_thu", q, "T11-26"), g2 = anh(), x = await api("gd_thu", "POST", "/excel/sync/undo", { batch_id: bSua.data.batch_id });
    ok("đợt sau đè lên cùng chuyến thì chặn 409", b2.data?.updated === 1 && x.ma === 409 && anh() === g2, [b2.error ?? b2.data?.updated, x.ma, x.error]);
    const y = await api("gd_thu", "POST", "/excel/sync/undo", { batch_id: b2.data?.batch_id });
    ok("hoàn tác đợt sau trước thì được", y.ma === 200 && cont("ABCU2100001").cuoc_goc === 6e6, y.error);
  }
  const s = await api("gd_thu", "POST", "/excel/sync/undo", { batch_id: bSua.data.batch_id });
  const a = JSON.parse(anh()), b = JSON.parse(truoc), lech = b[0].flatMap((x) => {
    const y = a[0].find((z) => z.id === x.id) ?? {};
    return Object.keys(x).filter((k2) => JSON.stringify(x[k2] ?? null) !== JSON.stringify(y[k2] ?? null)).map((k2) => [x.container_number, k2, x[k2], y[k2]]);
  });
  ok("hoàn tác trả đúng như cũ", s.ma === 200 && s.data.removed === 2 && s.data.restored === 6 && a[0].length === 25 && !lech.length && JSON.stringify(a[1]) === JSON.stringify(b[1]) && JSON.stringify(a[2]) === JSON.stringify(b[2]), [s.error ?? s.data, a[0].length, lech]);
  ok("hoàn tác lần hai bị chặn", (await api("gd_thu", "POST", "/excel/sync/undo", { batch_id: bSua.data.batch_id })).ma >= 400);
  const p = (await gui("gd_thu", file(v10, v11b))).data, k = await ap("gd_thu", p, "T11-26");
  ok("đưa lại sau hoàn tác vẫn vào được", k.data?.added === 2 && k.data.updated === 6, k.error ?? k.data);
  bSua = k;
  {
    const n = ds().length, x = cont("ABCU2100020");
    D.saveEntity("trips", x.id, { notes_r: "sửa chuyến mới thêm" }, x._version, user, "thử");
    const g2 = anh(), y = await api("gd_thu", "POST", "/excel/sync/undo", { batch_id: bSua.data.batch_id });
    ok("chuyến vừa thêm đã sửa tay cũng chặn", y.ma === 409 && ds().length === n && anh() === g2, [y.ma, y.error]);
  }
});
const v11c = () => sua(v11b, (a) => a);
await nhom("B4b. chuyến đã thu, đổi cước theo lựa chọn", async () => {
  let t = cont("ABCU2100006");
  D.saveEntity("trips", t.id, { customer_paid_date: "2026-11-20", customer_due_date: "2026-12-30" }, t._version, user, "ngày trả");
  let p = (await gui("gd_thu", file(v10, v11b))).data;
  const i = p.items.find((x) => x.conflicts?.some((c) => c.field === "cuoc_goc"));
  ok("hỏi đúng chỗ, có ghi chú đã thu", i?.conflicts[0].web === 56e5 && i.conflicts[0].excel === 7e6 && /thu/i.test(i.conflicts[0].note ?? ""), i);
  const r = await ap("gd_thu", p, "T11-26", { choices: { [i?.key]: { cuoc_goc: "EXCEL" } } });
  t = cont("ABCU2100006");
  ok("chọn Excel: thu đủ theo cước mới, giữ ngày trả và hạn trả", t.cuoc_goc === 7e6 && t.received_amount === 7e6 && t.customer_payment_status === "DA_TT" && t.customer_paid_date === "2026-11-20" && t.customer_due_date === "2026-12-30", [r.error, t.cuoc_goc, t.received_amount, t.customer_paid_date, t.customer_due_date]);
  t = cont("ABCU2100013");
  D.saveEntity("trips", t.id, { received_amount: 2e6, customer_paid_date: "2026-11-21" }, t._version, user, "thu một phần");
  const e = sua(v11b, (a) => {
    a.find((x) => x["SỐ CONT"] === "ABCU2100013")["CƯỚC VÀO"] = 66e5;
  });
  p = (await gui("gd_thu", file(v10, e))).data;
  const k = p.items.find((x) => x.conflicts?.some((c) => c.field === "cuoc_goc"));
  await ap("gd_thu", p, "T11-26");
  ok("thu một phần: hỏi, chưa ghi", !!k && cont("ABCU2100013").cuoc_goc === 63e5, k);
  await ap("gd_thu", p, "T11-26", { choices: { [k?.key]: { cuoc_goc: "EXCEL" } } });
  t = cont("ABCU2100013");
  ok("thu một phần: đổi cước, số đã thu giữ nguyên", t.cuoc_goc === 66e5 && t.received_amount === 2e6 && t.customer_paid_date === "2026-11-21", [t.cuoc_goc, t.received_amount, t.customer_paid_date]);
  v11b = e;
});
await nhom("B5. số sửa tay trên web", async () => {
  const t = cont("ABCU2100010"), w = (id, o) => {
    const x = ds().find((y) => y.id === id);
    D.saveEntity("trips", id, o, x._version, user, "thử tay");
  };
  w(t.id, { tien_duong: 777e3, customer_payment_status: "DA_TT" });
  let p = (await gui("gd_thu", file(v10, v11b))).data;
  ok("Excel không đổi thì giữ số web", !dem(p, "T11-26").changed && !dem(p, "T11-26").conflict, p.items.filter((i2) => i2.kind !== "MISSING").map((i2) => [i2.key, i2.kind, i2.changes, i2.conflicts]));
  const c = sua(v11b, (a) => {
    const r2 = a.find((x) => x["SỐ CONT"] === "ABCU2100010");
    r2["TIỀN ĐƯỜNG"] = 9e5;
    r2["DẦU"] = 120;
  });
  p = (await gui("gd_thu", file(v10, c))).data;
  const i = p.items.find((x) => x.kind === "CONFLICT");
  ok("khác cả ba thì hỏi", i?.conflicts.length === 1 && i.conflicts[0].field === "tien_duong" && i.conflicts[0].web === 777e3 && i.conflicts[0].excel === 9e5 && i.changes.some((x) => x.field === "dau_liters"), i);
  let r = await ap("gd_thu", p, "T11-26");
  ok("chưa chọn: dầu vào, tiền đường giữ web", cont("ABCU2100010").dau_liters === 120 && cont("ABCU2100010").tien_duong === 777e3, r.error ?? r.data?.updated);
  p = (await gui("gd_thu", file(v10, c))).data;
  ok("vẫn còn hỏi", dem(p, "T11-26").conflict === 1);
  const k = p.items.find((x) => x.kind === "CONFLICT").key;
  r = await ap("gd_thu", p, "T11-26", { choices: { [k]: { tien_duong: "WEB" } } });
  p = (await gui("gd_thu", file(v10, c))).data;
  ok("chọn giữ web thì lần sau thôi hỏi", !dem(p, "T11-26").conflict && cont("ABCU2100010").tien_duong === 777e3, [r.error, dem(p, "T11-26")]);
  const e = sua(c, (a) => {
    a.find((x) => x["SỐ CONT"] === "ABCU2100010")["TIỀN ĐƯỜNG"] = 95e4;
  });
  p = (await gui("gd_thu", file(v10, e))).data;
  r = await ap("gd_thu", p, "T11-26", { choices: { [p.items.find((x) => x.kind === "CONFLICT")?.key]: { tien_duong: "EXCEL" } } });
  ok("chọn lấy Excel thì đổi", cont("ABCU2100010").tien_duong === 95e4, r.error ?? r.data);
  v11b = e;
  const f = sua(v11b, (a) => {
    a.find((x) => x["SỐ CONT"] === "ABCU2100006")["ĐÃ TT"] = null;
  });
  p = (await gui("gd_thu", file(v10, f))).data;
  r = await ap("gd_thu", p, "T11-26");
  ok("đã thu không tự về chưa thu", p.items.some((x) => x.kind === "CONFLICT" && x.conflicts.some((y) => y.field === "customer_payment_status")) && cont("ABCU2100006").customer_payment_status === "DA_TT" && cont("ABCU2100006").received_amount === 7e6 && cont("ABCU2100006").customer_paid_date === "2026-11-20", p.items.filter((x) => x.kind === "CONFLICT"));
});
await nhom("B6. ô lỗi ở chuyến đã có", async () => {
  const c = sua(v11b, (a) => {
    const r2 = a.find((x) => x["SỐ CONT"] === "ABCU2100012");
    r2["TIỀN ĐƯỜNG"] = "LH600";
    r2["GHI CHÚ"] = "ghi chú mới";
    r2["CƯỚC VÀO"] = 65e5;
  }), p = (await gui("gd_thu", file(v10, c))).data, r = await ap("gd_thu", p, "T11-26"), t = cont("ABCU2100012");
  ok("ô lỗi không đè, ô khác vẫn vào", t.tien_duong === 5e5 && t.cuoc_goc === 65e5 && String(t.notes_r).includes("ghi chú mới"), [r.error, t.tien_duong, t.cuoc_goc, t.notes_r]);
  ok("vẫn báo ô lỗi", r.data?.items.some((i) => i.issues.some((x) => x.level === "LOI" && x.value === "LH600")), r.data?.items.map((i) => [i.key, i.kind]));
  const q = (await gui("gd_thu", file(v10, sua(c, (a) => {
    a.find((x) => x["SỐ CONT"] === "ABCU2100012")["TIỀN ĐƯỜNG"] = 6e5;
  })))).data;
  await ap("gd_thu", q, "T11-26");
  ok("sửa ô xong đưa lại thì vào", cont("ABCU2100012").tien_duong === 6e5, cont("ABCU2100012").tien_duong);
  v11b = sua(c, (a) => {
    a.find((x) => x["SỐ CONT"] === "ABCU2100012")["TIỀN ĐƯỜNG"] = 6e5;
  });
});
await nhom("B7. đưa nhầm file cũ", async () => {
  const p = (await gui("gd_thu", file(v10, sua(v11b, (a) => a.forEach((x) => {
    x["TIỀN ĐƯỜNG"] = 123e3;
  }))))).data, s = p.sheets.find((x) => x.sheet === "T11-26"), g = anh();
  ok("đổi quá nhiều thì đòi xác nhận", s.needs_confirm && s.confirm_reason, s);
  const r = await ap("gd_thu", p, "T11-26");
  ok("409 NEED_CONFIRM, không ghi", r.ma === 409 && r.code === "NEED_CONFIRM" && anh() === g, [r.ma, r.code]);
  const p2 = (await gui("gd_thu", file(v10, v11b.slice(0, 5)))).data;
  ok("thiếu quá nhiều dòng cũng đòi xác nhận", p2.sheets.find((x) => x.sheet === "T11-26").needs_confirm, dem(p2, "T11-26"));
  const k = await ap("gd_thu", p, "T11-26", { confirm: true });
  ok("xác nhận thì ghi", k.ma === 200 && k.data.updated > 10, k.error ?? k.data?.updated);
  const u = await api("gd_thu", "POST", "/excel/sync/undo", { batch_id: k.data.batch_id });
  ok("hoàn tác lô lớn", u.ma === 200 && anh() === g, u.error);
});
await nhom("B8. chuyến nhập tay, chuyến đã hủy, dòng nghi ngờ", async () => {
  const m = D.saveEntity("trips", null, { trip_date: "2026-10-25", customer_name: "KHÁCH TAY", route_name: "HP - LS", vehicle_plate: "15C-111.11", container_number: "TAYU1111111", container_size: "40HC", is_subcontractor: false, cuoc_goc: 8e6, cuoc_ra: 0, lift_on_fee: 0, lift_off_fee: 0, tien_duong: 0, dau_liters: 0, customer_payment_status: "CHUA_TT" }, null, user, "nhập tay"), n = ds().length;
  {
    const h0 = cont("ABCU2000007");
    D.saveEntity("trips", h0.id, { tien_duong: 0, dau_liters: 0 }, h0._version, user, "về 0 để hủy");
  }
  const huy = cont("ABCU2000007");
  D.deleteEntity("trips", huy.id, user, "hủy để thử", ds().find((x) => x.id === huy.id)._version);
  M.invalidateExcelMonthCache();
  const c = sua(v10, (a) => {
    a.push(dong(25, 10, { STT: 13, "NGÀY": "25/10/2026", "CHỦ HÀNG": "KHÁCH TAY", "TUYẾN": "HP - LS", "SỐ CONT": "TAYU1111111", "CƯỚC VÀO": 8e6, "TIỀN ĐƯỜNG": null, "DẦU": null }));
    Object.assign(a[8], { "SỐ CONT": "QQQU5555555", "CHỦ HÀNG": "KHÁCH KHÁC", "TUYẾN": "HP - TB" });
  });
  let p = (await gui("gd_thu", file(c, v11b))).data;
  ok("nhập tay thì ghép, không thêm", !p.items.some((i) => i.sheet === "T10-26" && i.kind === "NEW"), p.items.filter((i) => i.sheet === "T10-26").map((i) => [i.key, i.kind, i.suspect]));
  ok("đã hủy thì không thêm lại", dem(p, "T10-26").cancelled === 1, dem(p, "T10-26"));
  const s = p.items.find((i) => i.suspect);
  ok("sửa nhiều chỗ thì hỏi chuyến cũ hay mới", s?.kind === "HELD" && s.key === "T10-26#10", s);
  let r = await ap("gd_thu", p, "T10-26");
  ok("chưa trả lời thì không thêm", ds().length === n - 1 && !cont("QQQU5555555"), [r.error, ds().length, n]);
  p = (await gui("gd_thu", file(c, v11b))).data;
  r = await ap("gd_thu", p, "T10-26", { choices: { [s?.key]: { suspect: "SAME" } } });
  ok("chọn chuyến cũ thì cập nhật", ds().length === n - 1 && cont("QQQU5555555")?.customer_name === "KHÁCH KHÁC", r.error ?? r.data);
  ok("chuyến tay giữ nguyên cước", cont("TAYU1111111").id === m.id && cont("TAYU1111111").cuoc_goc === 8e6);
  v10.splice(0, 99, ...c);
});
await nhom("B9. tên viết khác nhau", async () => {
  const c = sua(v10, (a) => {
    a.push(dong(14, 10, { "CHỦ HÀNG": "KHÁCH  A.", BKS: "15C11110" }), dong(15, 10, { "CHỦ HÀNG": "KHACH B" }), dong(16, 10, { "CHỦ HÀNG": "khách c" }));
  }), p = (await gui("gd_thu", file(c, v11b))).data, r = await ap("gd_thu", p, "T10-26");
  const x = ["14", "15", "16"].map((i) => cont("ABCU20000" + i));
  ok("khác khoảng trắng, dấu chấm, hoa thường thì về tên cũ", x[0]?.customer_name === "KHÁCH A" && x[2]?.customer_name === "KHÁCH C", x.map((y) => y?.customer_name));
  ok("biển số về cách viết cũ", x[0]?.vehicle_plate === "15C-111.10" || x[0]?.bks_raw === "15C-111.10", [x[0]?.vehicle_plate, x[0]?.bks_raw]);
  ok("thiếu dấu thì giữ chữ và nhắc", x[1]?.customer_name === "KHACH B" && p.items.some((i) => i.issues.some((q2) => /Gần giống/i.test(q2.message))), [x[1]?.customer_name, r.error]);
  v10.splice(0, 99, ...c);
  const q = (await gui("gd_thu", file(c, v11b))).data;
  ok("đưa lại không đổi gì", !dem(q, "T10-26").changed && !dem(q, "T10-26").new && !dem(q, "T10-26").conflict, [dem(q, "T10-26"), q.items.filter((i) => i.changes?.length).map((i) => [i.key, i.changes])]);
});
await nhom("B10. phơi, khóa sổ, hai người cùng lúc, hết hạn", async () => {
  let c = sua(v10, (a) => {
    a[1]["PHƠI"] = 9e5;
  }), p = (await gui("gd_thu", file(c, v11b))).data;
  const d0 = tong("direct_cost"), a0 = db.prepare("SELECT COUNT(*) n FROM eir_advances").get().n;
  const f = p.items.find((i) => i.conflicts?.some((x) => x.field === "phoi" && x.excel === 9e5));
  ok("phơi của chuyến cũ thì hỏi, có số tiền theo tháng", !!f && p.sheets.find((x) => x.sheet === "T10-26").phoi_ask?.amount === 9e5 && p.sheets.find((x) => x.sheet === "T10-26").phoi_ask.count === 1, p.sheets[0]);
  await ap("gd_thu", p, "T10-26");
  ok("chưa chọn thì không thêm phơi", db.prepare("SELECT COUNT(*) n FROM eir_advances").get().n === a0);
  let r = await ap("gd_thu", p, "T10-26", { choices: { [f?.key]: { phoi: "EXCEL" } } });
  ok("chọn thì thêm khoản phơi chưa hoàn, chi phí không đổi", db.prepare("SELECT COUNT(*) n FROM eir_advances").get().n === a0 + 1 && db.prepare("SELECT advance_amount a, refunded_amount r FROM eir_advances ORDER BY created_at DESC, rowid DESC").get().r === 0 && tong("direct_cost") === d0, r.error);
  const u = await api("gd_thu", "POST", "/excel/sync/undo", { batch_id: r.data?.batch_id });
  ok("hoàn tác bỏ khoản phơi", u.ma === 200 && db.prepare("SELECT COUNT(*) n FROM eir_advances").get().n === a0, u.error);
  c = sua(v10, (a) => a.push(dong(21, 10)));
  p = (await gui("gd_thu", file(c, v11b))).data;
  const n = ds().length, hai = await Promise.all([ap("gd_thu", p, "T10-26"), ap("gd_thu", p, "T10-26")]);
  ok("bấm hai lần cùng lúc không nhân đôi", ds().length === n + 1 && hai.some((x) => x.ma === 200), [hai.map((x) => [x.ma, x.error, x.data?.added]), ds().length - n]);
  v10.splice(0, 99, ...c);
  const kq = await api("gd_thu", "POST", "/period-lock/lock", { period_month: "2026-10", notes: "thử" });
  ok("khóa sổ để thử", kq.ma === 200, kq.error);
  c = sua(v10, (a) => {
    a[0]["CƯỚC VÀO"] = 99e5;
    a.push(dong(22, 10));
  });
  p = (await gui("gd_thu", file(c, v11b))).data;
  const g = anh();
  r = await ap("gd_thu", p, "T10-26");
  ok("tháng khóa sổ không ghi", dem(p, "T10-26").locked >= 2 && anh() === g, [dem(p, "T10-26"), r.ma, r.error]);
  {
    const b = db.prepare(`SELECT id FROM import_batches WHERE sheet_name LIKE 'T10-26%' AND notes LIKE '%"sync"%' ORDER BY created_at DESC, rowid DESC`).get(), u2 = await api("gd_thu", "POST", "/excel/sync/undo", { batch_id: b?.id });
    ok("tháng khóa sổ: hoàn tác bị chặn 423", u2.ma === 423 && anh() === g, [b, u2.ma, u2.error]);
  }
  ok("mã bản không có → 410", (await ap("gd_thu", { plan_id: randomUUID() }, "T10-26")).code === "PLAN_EXPIRED");
});
await nhom("B12. đảo thứ tự, chèn dòng, hai chuyến gần giống, sửa ngày và tên, đứt mạng", async () => {
  const g9 = (x, y, z, o = {}) => ({ ...dong(x, 9), "NGÀY": "08/9/2026", "CHỦ HÀNG": "KHÁCH ĐÔI", "TUYẾN": "HP - QN", "SỐ CONT": null, "CƯỚC VÀO": 3e6, BKS: y, "TIỀN ĐƯỜNG": z, ...o }), v9 = [...Array.from({ length: 8 }, (_, i) => dong(i + 1, 9)), g9(9, "15C-777.77", 1e5), g9(10, "15C-888.88", 2e5), g9(11, "15C-999.99", 3e5), { ...dong(12, 9), "SỐ CONT": "ABCU1900001", "NGÀY": "28/9/2026" }], f9 = (a) => wb({ "T9-26": sheet(a.map((x, i) => ({ ...x, STT: i + 1 }))) }), t9 = () => ds().filter((t2) => t2.trip_date?.startsWith("2026-09")), c9 = (p2) => dem(p2, "T9-26");
  let p = (await gui("kt_thu", f9(v9))).data;
  const ac = new AbortController(), run_id = randomUUID(), gọi = fetch(goc + "/api/v1/excel/sync/apply", { method: "POST", signal: ac.signal, headers: { "content-type": "application/json", authorization: "Bearer " + tk.kt_thu, "idempotency-key": randomUUID() }, body: JSON.stringify({ plan_id: p.plan_id, sheet: "T9-26", run_id, confirm: false, choices: {} }) }).catch(() => {
  });
  await new Promise((r2) => setTimeout(r2, 15));
  ac.abort();
  await gọi;
  await new Promise((r2) => setTimeout(r2, 400));
  let r = await ap("kt_thu", p, "T9-26", { run_id });
  ok("đứt mạng rồi gọi lại: đủ 12, không nhân đôi", t9().length === 12 && r.ma === 200, [t9().length, r.error]);
  p = (await gui("kt_thu", f9([...v9].reverse()))).data;
  ok("đảo ngược thứ tự: không đổi gì", c9(p).same === 12, [c9(p), p.items.filter((i) => i.kind !== "SAME").map((i) => [i.key, i.kind, i.changes])]);
  p = (await gui("kt_thu", f9([{ ...dong(20, 9), "SỐ CONT": "NEWU0000001" }, ...v9]))).data;
  ok("chèn dòng đầu bảng: chỉ 1 mới", c9(p).same === 12 && c9(p).new === 1, c9(p));
  const d = sua(v9, (a) => {
    a[9]["TIỀN ĐƯỜNG"] = 25e4;
    a.unshift(a.splice(10, 1)[0]);
  });
  p = (await gui("kt_thu", f9(d))).data;
  r = await ap("kt_thu", p, "T9-26");
  ok("ba chuyến gần giống, sửa một: đúng xe được sửa", c9(p).changed === 1 && c9(p).same === 11 && t9().find((t2) => t2.vehicle_plate === "15C-888.88").tien_duong === 25e4 && t9().find((t2) => t2.vehicle_plate === "15C-777.77").tien_duong === 1e5 && t9().find((t2) => t2.vehicle_plate === "15C-999.99").tien_duong === 3e5, [c9(p), r.error]);
  const e = sua(d, (a) => {
    a.find((x) => x["SỐ CONT"] === "ABCU1900003")["NGÀY"] = "19/9/2026";
    a.find((x) => x["SỐ CONT"] === "ABCU1900004")["CHỦ HÀNG"] = "KHÁCH TÊN KHÁC";
    a.find((x) => x["SỐ CONT"] === "ABCU1900001" && x["NGÀY"] === "28/9/2026")["CƯỚC VÀO"] = 77e5;
  });
  p = (await gui("kt_thu", f9(e))).data;
  r = await ap("kt_thu", p, "T9-26");
  ok("sửa ngày, tên, cont lặp: cập nhật đúng chuyến", t9().length === 12 && c9(p).changed === 3 && t9().find((t2) => t2.container_number === "ABCU1900003").trip_date === "2026-09-19" && t9().find((t2) => t2.container_number === "ABCU1900004").customer_name === "KHÁCH TÊN KHÁC" && t9().filter((t2) => t2.container_number === "ABCU1900001").map((t2) => t2.cuoc_goc).sort().join() === "5100000,7700000", [c9(p), r.error, t9().length]);
  const t = t9().find((x) => x.container_number === "ABCU1900005"), raw = JSON.parse(db.prepare("SELECT raw_data FROM trips WHERE id=?").get(t.id).raw_data);
  delete raw.excel_base;
  delete raw.toll_fee;
  delete raw.tien_duong;
  db.prepare("UPDATE trips SET raw_data=? WHERE id=?").run(JSON.stringify(raw), t.id);
  D.saveEntity("trips", t.id, { tien_duong: 0 }, t._version, user, "xóa tay");
  p = (await gui("kt_thu", f9(e))).data;
  ok("dữ liệu cũ thiếu trường mà web khác Excel: hỏi, không đè", p.items.some((i) => i.conflicts?.some((c) => c.field === "tien_duong" && c.web === 0 && c.excel === 5e5)) && !p.items.some((i) => i.changes?.some((c) => c.field === "tien_duong")), p.items.filter((i) => i.kind !== "SAME").map((i) => [i.kind, i.changes, i.conflicts]));
});
await nhom("B13. file mất cột, cước bị xóa trắng", async () => {
  const v8 = Array.from({ length: 6 }, (_, i) => dong(i + 1, 8, i === 2 ? { "ĐÃ TT": "ĐÃ TT" } : i === 3 ? { "TƯƠI": "TƯƠI" } : {})), f8 = (a, h) => wb({ "T8-26": sheet(a, h) }), t8 = () => ds().filter((t) => t.trip_date?.startsWith("2026-08")), bo = (...x) => H.filter((h) => !x.includes(h)), s8 = (p2) => p2.sheets.find((x) => x.sheet === "T8-26");
  let p = (await gui("kt_thu", f8(v8))).data, r = await ap("kt_thu", p, "T8-26");
  ok("nền tháng 8", t8().length === 6, r.error);
  const g = anh();
  for (const c of ["CƯỚC VÀO", "NGÀY", "CHỦ HÀNG"]) {
    p = (await gui("kt_thu", f8(v8, bo(c)))).data;
    ok(`mất cột ${c}: không đọc tháng đó, báo tên cột`, !s8(p) && p.bad_sheets?.[0]?.sheet === "T8-26" && p.bad_sheets[0].missing.includes(c), [p.bad_sheets, p.sheets.map((x) => x.counts)]);
  }
  p = (await gui("kt_thu", f8(v8, bo("TIỀN ĐƯỜNG", "DẦU", "TƯƠI", "ĐÃ TT", "SỐ CONT")))).data;
  r = await ap("kt_thu", p, "T8-26", { confirm: true });
  ok("mất cột tiền, trạng thái, số cont: giữ số web, không hỏi, có báo", anh() === g && s8(p).counts.same === 6 && s8(p).missing_columns.some((x) => /đường/i.test(x.label) && x.count === 6), [s8(p), p.items.filter((i) => i.kind !== "SAME").map((i) => [i.kind, i.changes, i.conflicts])]);
  p = (await gui("kt_thu", f8(v8))).data;
  ok("cột có lại thì vẫn khớp", s8(p).counts.same === 6 && !s8(p).missing_columns.length, s8(p));
  p = (await gui("kt_thu", f8(sua(v8, (a) => {
    a[0]["CƯỚC VÀO"] = null;
  })))).data;
  r = await ap("kt_thu", p, "T8-26");
  ok("cước bị xóa trắng: hỏi, không về 0", s8(p).counts.conflict === 1 && anh() === g, [s8(p).counts, r.error]);
});
await nhom("B14. cập nhật không làm mất đối trừ, hạn trả, trạng thái phơi", async () => {
  const v7 = Array.from({ length: 5 }, (_, i) => dong(i + 1, 7, i === 0 ? { "PHƠI": 8e5 } : {})), f7 = (a) => wb({ "T7-26": sheet(a, Hphoi) });
  let p = (await gui("gd_thu", f7(v7))).data, r = await ap("gd_thu", p, "T7-26");
  const so = "ABCU1700001";
  ok("nền tháng 7", r.data?.added === 5, r.error);
  let t = cont(so);
  D.saveEntity("trips", t.id, { offset_amount: 1e6, customer_due_date: "2026-12-25" }, t._version, user, "đối trừ một phần");
  db.prepare("UPDATE eir_advances SET refund_status='DA_HOAN', refunded_amount=advance_amount, completed_date='2026-07-20', reference_code='ANH-THU' WHERE trip_id=?").run(t.id);
  M.invalidateExcelMonthCache();
  const phoi = () => JSON.stringify(db.prepare("SELECT * FROM eir_advances WHERE trip_id=?").all(t.id).map(({ updated_at, ...x }) => x)), p0 = phoi();
  p = (await gui("gd_thu", f7(sua(v7, (a) => {
    a[0]["TIỀN ĐƯỜNG"] = 65e4;
    a[0]["ĐÃ TT"] = "ĐÃ TT";
  })))).data;
  r = await ap("gd_thu", p, "T7-26");
  t = cont(so);
  ok("sang đã trả: giữ đối trừ và hạn trả, tiền thu = cước trừ đối trừ, ngày trả để trống", t.tien_duong === 65e4 && t.customer_payment_status === "DA_TT" && t.offset_amount === 1e6 && t.received_amount === t.cuoc_goc - 1e6 && t.customer_due_date === "2026-12-25" && !t.customer_paid_date, [r.error, r.data?.updated, t.tien_duong, t.customer_payment_status, t.offset_amount, t.received_amount, t.customer_due_date, t.customer_paid_date]);
  ok("khoản phơi đã hoàn giữ nguyên", p0.includes("DA_HOAN") && p0.includes("ANH-THU") && phoi() === p0, [p0, phoi()]);
  const u = await api("gd_thu", "POST", "/excel/sync/undo", { batch_id: r.data?.batch_id });
  t = cont(so);
  ok("hoàn tác: về chưa trả, đối trừ và phơi còn", u.ma === 200 && t.customer_payment_status === "CHUA_TT" && t.offset_amount === 1e6 && !t.received_amount && t.customer_due_date === "2026-12-25" && phoi() === p0, [u.ma, u.error, t.customer_payment_status, t.offset_amount, t.received_amount]);
});
await nhom("B11. cách nhập cũ còn chạy", async () => {
  const f = new FormData();
  f.append("file", new Blob([wb({ "T8-26": sheet([dong(1, 8), dong(2, 8)]) })]), "t9.xlsx");
  const p = await api("kt_thu", "POST", "/excel/preview", f);
  ok("xem trước kiểu cũ", p.ma === 200 && p.data?.rows?.length === 2, p.error);
});
sv.close?.();
log(`KẾT QUẢ: ${dat} đạt, ${hong} hỏng`);
try {
  db.close?.();
  fs.rmSync(temp, { recursive: true, force: true });
} catch {
}
process.exit(hong ? 1 : 0);
