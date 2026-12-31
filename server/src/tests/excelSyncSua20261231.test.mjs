// Kiểm hồi quy M1–M12, mỗi lần chạy dùng SQLite tạm.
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
const kt = "kt_thu", gd = "gd_thu";
const xem = async (s, rows, headers = H, edit) => {
  const r = await gui(kt, wb({ [s]: sheet(rows, headers, edit) }));
  if (!r.data) throw Error(r.error);
  return r.data;
};
const ghi = async (s, rows, headers, edit) => {
  const r = await ap(kt, await xem(s, rows, headers, edit), s);
  if (!r.data) throw Error(r.error);
  return r.data;
};
const hoan = batch_id => api(gd, "POST", "/excel/sync/undo", { batch_id });
const tay = (so, fields) => {
  const t = cont(so);
  D.saveEntity("trips", t.id, fields, t._version, user, "sửa tay");
};
const phoi = id => db.prepare("SELECT * FROM eir_advances WHERE trip_id=?").get(id);
const khoa = m => api(gd, "POST", "/period-lock/lock", { period_month: m, notes: "thử" });
const rieng = H.map(x => x === "NÂNG HẠ" ? "PHƠI NÂNG HẠ" : x);
await nhom("Gỡ ngược các đợt trên chuyến mới", async () => {
  const s = "T2-25", key = s + "#2";
  const bang = ["director_records", "director_history", "containers", "expenses", "eir_advances", "eir_advance_history", "eir_refunds", "trips"];
  const demBang = () => bang.map(b => db.prepare("SELECT COUNT(*) n FROM " + b).get().n);
  const xemDot = async row => (await gui(gd, wb({ [s]: sheet([row]) }))).data;
  const dot = async (p, run_id, chon) => {
    const r = await ap(gd, p, s, { run_id, attempt_id: randomUUID(), choices: chon ? { [key]: { phoi: chon } } : {} });
    if (!r.data?.batch_id) throw Error(r.error || "Thiếu đợt " + JSON.stringify(r.data?.sheet_plan));
    return r.data.batch_id;
  };
  const trangThai = id => {
    const t = ds().find(x => x.id === id);
    const raw = db.prepare("SELECT updated_at,eir_paid_status,raw_data FROM trips WHERE id=?").get(id);
    return JSON.stringify([t?._version, raw]);
  };
  for (const [ten, sua, chon] of [
    ["phơi EXCEL", null, "EXCEL"], ["phơi WEB", null, "WEB"],
    ["cước", { "CƯỚC VÀO": 68e5 }], ["tiền đường", { "TIỀN ĐƯỜNG": 72e4 }],
    ["thanh toán", { "ĐÃ TT": "ĐÃ TT" }], ["số cont", { "SỐ CONT": "MOIU1234567" }],
    ["ba đợt", { "TIỀN ĐƯỜNG": 81e4 }]
  ]) {
    const truoc = demBang(), run = randomUUID();
    const a = dong(1, 2, { "NGÀY": "02/02/2025", ...(chon ? { "NÂNG HẠ": 12e5, "TƯƠI": "TƯƠI" } : {}) });
    const p = await xemDot(a), x = await dot(p, run), id = cont(a["SỐ CONT"]).id, moc = trangThai(id);
    const b = { ...a, ...sua }, y = await dot(chon ? p : await xemDot(b), run, chon);
    ok(ten + " chặn gỡ sai thứ tự", (await hoan(x)).ma === 409);
    if (ten === "ba đợt") {
      const moc2 = trangThai(id);
      const z = await dot(await xemDot({ ...b, "SỐ CONT": "THRU7654321" }), run);
      const u = await hoan(z);
      ok("gỡ đợt 3 trả đúng đợt 2", u.ma === 200 && trangThai(id) === moc2, u);
    }
    const v = await hoan(y);
    ok(ten + " gỡ đợt 2 trả đúng mốc 1", v.ma === 200 && trangThai(id) === moc, v);
    const u = await hoan(x), sau = demBang();
    ok(ten + " gỡ đợt 1 không sót dòng", u.ma === 200 && sau.every((n, i) => n === truoc[i]), [u, truoc, sau]);
  }
  for (const i of [1, 2, 3, 4]) {
    const a = dong(i, 2, { "NGÀY": "0" + i + "/02/2025", "SỐ CONT": "TAYU123456" + i, "NÂNG HẠ": 12e5 }), so = a["SỐ CONT"];
    const run = randomUUID(), p = await xemDot(a), x = await dot(p, run);
    if (i === 1) tay(so, { cuoc_goc: 64e5 });
    const y = i === 4 ? await dot(await xemDot({ ...a, "TIỀN ĐƯỜNG": 82e4 }), run)
      : await dot(i === 1 ? await xemDot(a) : p, run, "EXCEL");
    if (i === 2) tay(so, { cuoc_goc: 64e5 });
    if (i === 4) db.prepare("UPDATE import_batches SET notes=json_remove(notes,'$.sync.trip_versions') WHERE id=?").run(x);
    const v = await hoan(y);
    if (i === 3) tay(so, { cuoc_goc: 64e5 });
    const u = await hoan(x);
    const ten = ["", "sửa trước đợt 2", "sửa sau đợt 2", "sửa sau khi gỡ đợt 2", "đợt cũ thiếu mốc"];
    if (i === 4) {
      ok(ten[i] + " giữ bộ chặn cũ", v.ma === 200 && u.ma === 409 && !!cont(so), [v, u]);
    } else {
      ok(ten[i], v.ma === (i === 2 ? 409 : 200) && u.ma === 409 && cont(so)?.cuoc_goc === 64e5 &&
        !!phoi(cont(so).id) === (i === 2), [v, u]);
    }
  }
});
await nhom("M1. Hai ký hiệu nợ", async () => {
  const s = "T1-26", a = dong(1, 1), so = a["SỐ CONT"];
  await ghi(s, [a]);
  tay(so, { received_amount: 1e6, offset_amount: 2e5, customer_paid_date: "2026-01-03" });
  for (const term of ["X", "CN 30 NGÀY"]) {
    await ghi(s, [{ ...a, "TƯƠI": term }]);
    const t = cont(so);
    ok("M1 giữ tiền và ngày " + term, t.received_amount === 1e6 && t.offset_amount === 2e5 && t.customer_paid_date === "2026-01-03" && t.customer_payment_status === (term === "X" ? "X" : "CHUA_TT"));
  }
});
await nhom("M2. Bản đã xem và lần gửi lại", async () => {
  const a = dong(1, 2), b = dong(1, 3), s = "T2-26", t = "T3-26", so = a["SỐ CONT"];
  const file = (x, y) => wb({ [s]: sheet([x]), [t]: sheet([y]) });
  const p = (await gui(kt, file(a, b))).data, run_id = randomUUID(), opts = { run_id, attempt_id: randomUUID() };
  const x = await ap(kt, p, s, opts), y = await ap(kt, p, t, opts);
  ok("M2 hai tháng ghi liền", x.data?.added === 1 && y.data?.added === 1 && y.data.run_batches.length === 2 && y.data.run_batches[0].batch_id === x.data.batch_id, [x.error, y.error]);
  tay(so, { cuoc_goc: 65e5 });
  const replay = await ap(kt, p, s, opts);
  ok("M2 gửi lại trả đúng đợt, giữ số sửa tay", replay.data?.batch_id === x.data.batch_id && replay.data.added === 1 && cont(so).cuoc_goc === 65e5);
  const u = await hoan(y.data.batch_id);
  const again = await ap(kt, p, s, opts);
  ok("M2 bỏ đợt đã hoàn tác", u.ma === 200 && again.data?.run_batches.length === 1 && again.data.run_batches[0].sheet === s, u);
  const c = dong(2, 2), q = await xem(s, [{ ...a, "CƯỚC VÀO": 68e5 }, c]);
  tay(so, { cuoc_goc: 72e5 });
  const chon = { choices: { [s + "#2"]: { cuoc_goc: "EXCEL" } }, attempt_id: randomUUID() };
  const stale = await ap(kt, q, s, chon);
  ok("M2 trả số mới và không thêm dở", stale.ma === 409 && stale.code === "STALE" && stale.data?.sheet_plan.sheet === s && stale.data.items[0].conflicts[0].web === 72e5 && !cont(c["SỐ CONT"]) && cont(so).cuoc_goc === 72e5, stale);
  const retry = await ap(kt, q, s, chon);
  ok("M2 chọn lại theo số mới", retry.data?.updated === 1 && retry.data.added === 1 && cont(so).cuoc_goc === 68e5, retry.error);
  const z = await xem(s, [{ ...a, "CƯỚC VÀO": 69e5 }, c]);
  tay(c["SỐ CONT"], { notes_r: "không liên quan" });
  ok("M2 sửa chuyến không sắp ghi không làm STALE", (await ap(kt, z, s)).data?.updated === 1);
  const both = (await gui(kt, file({ ...a, "CƯỚC VÀO": 71e5 }, b))).data;
  tay(so, { notes_r: "sửa sau khi xem" });
  await ap(kt, both, t);
  ok("M2 ghi tháng 3 không nhận thầm thay đổi tháng 2", (await ap(kt, both, s)).code === "STALE");
});
await nhom("M3. Đổi giữa thu và đối trừ", async () => {
  const s = "T4-26", a = dong(1, 4, { "TƯƠI": "TƯƠI" }), so = a["SỐ CONT"];
  await ghi(s, [a]);
  for (const status of ["ĐỐI TRỪ", "ĐÃ TT"]) {
    const p = await xem(s, [{ ...a, "ĐÃ TT": status }]);
    ok("M3 hỏi khi đổi sang " + status, p.items[0]?.conflicts.some(c => c.field === "customer_payment_status"));
    const r = await ap(kt, p, s, { choices: { [s + "#2"]: { customer_payment_status: "EXCEL" } } });
    const t = cont(so), off = status === "ĐỐI TRỪ";
    ok("M3 chuyển trọn tiền " + status, r.ma === 200 && t.customer_payment_status === (off ? "DOI_TRU" : "DA_TT") && t.offset_amount === (off ? 51e5 : 0) && t.received_amount === (off ? 0 : 51e5), r.error);
  }
});
await nhom("M6. Tên sheet cùng tháng", async () => {
  const a = dong(2, 5), s = "T5-2026";
  await ghi("T5-26", [a]);
  const id = cont(a["SỐ CONT"]).id;
  const b = { ...a, "CHỦ HÀNG": "CÔNG TY MỚI" };
  const r = await ghi(s, [b]);
  ok("M6 ghép cũ hoặc hỏi, không nhân đôi", !r.added && cont(a["SỐ CONT"]).id === id && (r.updated === 1 || r.items.some(i => i.suspect)));
  const again = await ghi(s, [b]);
  ok("đưa lại không có đợt mới", !again.batch_id && !again.updated && !again.added);
});
await nhom("M7, M8, M12. Kiểm ô", async () => {
  const s = "T6-26", rows = Array.from({ length: 9 }, (_, i) => dong(i + 1, 6));
  rows[0]["TƯƠI"] = null;
  rows[4]["CƯỚC RA"] = "ĐÃ TT 3.000.000";
  rows[5]["CƯỚC RA"] = "ĐÃ TT";
  rows[6]["SỐ CONT"] = null;
  rows[7] = { STT: "TỔNG" };
  const edit = sh => {
    for (const cell of ["N2", "C3", "O4"]) sh[cell] = { t: "e", v: 23, f: "A1+#REF!" };
    sh.P5 = { t: "n", f: "A1+1" };
    sh.M8.f = "SUM(5000000,700000)";
    sh.M9 = { t: "n", v: 57e5, f: "SUM(M2:M8)" };
    sh.D10 = { t: "e", v: 42 };
  };
  const p = await xem(s, rows, H, edit), r = await ap(kt, p, s);
  for (const cell of ["N2", "C3", "O4", "P5", "D10"]) {
    ok("M7 giữ dòng " + cell, p.items.some(i => i.kind === "HELD" && i.issues.some(z => z.level === "LOI" && z.cell === cell)));
  }
  ok("M8 lẫn tiền thì lỗi, chỉ chữ vẫn được", p.items.some(i => i.kind === "HELD" && i.issues.some(z => z.cell === "L6" && z.suggest === 3e6)) && cont(rows[5]["SỐ CONT"])?.subcontractor_payment_status === "DA_TT");
  ok("M12 giữ SUM của chuyến, bỏ TỔNG", p.sheets[0].rows === 8 && r.data?.added === 2 && ds().some(t => t.source_sheet === s && t.cuoc_goc === 57e5), p.sheets);
  // XLSX không có <v> khác với công thức có kết quả 0.
  const zip = XLSX.CFB.read(wb({ [s]: sheet([dong(15, 6), dong(16, 6)], H, sh => {
    sh.I2 = { t: "n", f: "1+1", v: 2 };
    sh.I3 = { t: "n", f: "1-1", v: 0 };
  }) }), { type: "buffer" });
  const xml = XLSX.CFB.find(zip, "/xl/worksheets/sheet1.xml");
  xml.content = Buffer.from(xml.content.toString().replace("<f>1+1</f><v>2</v>", "<f>1+1</f>"));
  xml.size = xml.content.length;
  const missing = await gui(gd, XLSX.CFB.write(zip, { type: "buffer", fileType: "zip" }));
  ok("M7 thiếu kết quả khác với 0", missing.data?.items.some(i => i.kind === "HELD" && i.issues.some(z => z.cell === "I2")) && missing.data.items.some(i => i.row === 3 && i.kind === "NEW"), missing);
  const old = rows[5], t = cont(old["SỐ CONT"]);
  await ghi(s, [{ ...old, "TƯƠI": null, "TIỀN ĐƯỜNG": 77e4 }], H, sh => {
    sh.N2 = { t: "e", v: 23 };
    sh.C2 = { t: "e", v: 42 };
  });
  const after = cont(old["SỐ CONT"]);
  ok("M7 giữ khách và tiền thu, vẫn ghi ô tốt", after.customer_name === t.customer_name && after.received_amount === 0 && after.tien_duong === 77e4);
});
await nhom("M9. Cột địa điểm và phí", async () => {
  const h = [...H, "NÂNG", "PHÍ NÂNG", "HẠ", "PHÍ HẠ"], s = "T7-26";
  const a = dong(1, 7, { "NÂNG": "A", "PHÍ NÂNG": 6e5, "HẠ": "B", "PHÍ HẠ": 4e5 });
  await ghi(s, [a], h);
  const ngan = h.filter(c => !c.startsWith("PHÍ"));
  await ghi(s, [a], ngan);
  const t = cont(a["SỐ CONT"]);
  ok("M9 không xóa phí", t.lift_on_fee === 6e5 && t.lift_off_fee === 4e5);
  await ghi(s, [{ ...a, "NÂNG": 9e5 }], ngan);
  ok("M9 NÂNG là tiền", cont(a["SỐ CONT"]).lift_on_fee === 9e5);
});
await nhom("Ô cộng tổng: giữ lại, sửa lại và hoàn tác", async () => {
  const s = "T7-26", rieng = i => ({ "TUYẾN": "TUYẾN TỔNG " + i, BKS: "15C-222.2" + i });
  const x = dong(11, 7, { ...rieng(1), "TIỀN ĐƯỜNG": 184e5 }), y = dong(12, 7, rieng(2)), z = dong(13, 7, rieng(3));
  await ghi(s, [x]);
  const so = x["SỐ CONT"], tongO = sh => {
    sh.I2 = { t: "n", v: 184e5, f: "SUBTOTAL(9,I10:I40)" };
    sh.I3 = { t: "n", v: 9e5, f: "SUM(I10:I40)" };
  };
  const rows = [{ ...x, "PHÁT SINH": 3e5 }, y, z];
  const p = await xem(s, rows, H, tongO), loi = c => p.items.find(i => i.issues?.some(v => v.level === "LOI" && v.cell === c));
  ok("Cộng tổng: báo web đang ghi số này", loi("I2")?.issues.some(v => v.web_same === true) && loi("I3")?.kind === "HELD", p.items);
  const r = await ap(kt, p, s);
  ok("Cộng tổng: ô tốt vẫn ghi, ô tổng giữ nguyên", cont(so).other_costs === 3e5 && cont(so).tien_duong === 184e5 && !cont(y["SỐ CONT"]) && Boolean(cont(z["SỐ CONT"])), r);
  const u = await hoan(r.data.batch_id);
  ok("Cộng tổng: hoàn tác đợt có ô bị giữ", u.ma === 200 && !cont(so).other_costs && cont(so).tien_duong === 184e5 && !cont(z["SỐ CONT"]), u);
  const sua = await ghi(s, [{ ...x, "TIỀN ĐƯỜNG": null }]);
  ok("Cộng tổng: xóa trắng thì web sửa theo", cont(so).tien_duong === 0 && !sua.items.some(i => i.kind === "CONFLICT"), sua);
  ok("Cộng tổng: hoàn tác lần sửa", (await hoan(sua.batch_id)).ma === 200 && cont(so).tien_duong === 184e5);
});
await nhom("M10. Chờ chọn phơi", async () => {
  const s = "T8-26", a = dong(1, 8, { "NÂNG HẠ": 12e5, "TƯƠI": null });
  const p = await xem(s, [a]), r = await ap(kt, p, s);
  const id = cont(a["SỐ CONT"]).id;
  ok("M10 thêm trước hỏi sau", p.sheets[0].phoi_new.count === 0 && r.data?.added === 1 && !phoi(id) && r.data.items.some(i => i.kind === "CONFLICT" && i.conflicts.some(c => c.field === "phoi" && c.excel === 12e5)), r);
  const chon = await ap(kt, p, s, { choices: { [s + "#2"]: { phoi: "EXCEL" } } });
  ok("M10 chọn tạo đúng một phơi", chon.data?.updated === 1 && phoi(id)?.advance_amount === 12e5 && !phoi(id).refunded_amount, chon.error);
  ok("M10 không hỏi lại", !(await ghi(s, [a])).items.some(i => i.kind === "CONFLICT"));
  const u = await hoan(chon.data.batch_id);
  ok("M5 hoàn tác phơi bình thường", u.ma === 200 && !phoi(id), u);
  const b = dong(2, 8, { "PHƠI NÂNG HẠ": 7e5, "TƯƠI": null });
  const direct = await ghi(s, [b], rieng);
  ok("M10 phơi riêng tạo và hoàn ngay", phoi(cont(b["SỐ CONT"]).id)?.refunded_amount === 7e5);
  ok("M5 hoàn tác chuyến mới có phơi TƯƠI", (await hoan(direct.batch_id)).ma === 200 && !cont(b["SỐ CONT"]));
});
await nhom("M11. Trùng đủ năm phần", async () => {
  const s = "T9-26", a = dong(4, 9), so = a["SỐ CONT"], moi = "KHAC1111111";
  await ghi(s, [a]);
  const id = cont(so).id;
  const r = await ghi(s, [{ ...a, "SỐ CONT": moi }, { ...a, STT: 5, "CƯỚC VÀO": 75e5 }]);
  ok("M11 ưu tiên đúng mã cũ", cont(so)?.id === id && cont(so)?.cuoc_goc === 75e5 && cont(moi)?.id !== id && r.added === 1);
  const u = await hoan(r.batch_id);
  ok("M11 hoàn tác trọn đợt hỗn hợp", u.ma === 200 && cont(so).cuoc_goc === 54e5 && !cont(moi), u);
  await ghi(s, [{ ...a, "SỐ CONT": moi }]);
  const c = db.prepare("SELECT container_number n,json_extract(value,'$.container_number') d FROM containers JOIN director_records ON record_id=trip_id WHERE trip_id=?").get(id);
  ok("M11 hai bảng cùng số", c?.n === moi && c.d === moi, c);
});
await nhom("M4. Khóa kỳ gốc", async () => {
  const a = dong(5, 11, { "NGÀY": "30/10/2026" }), b = { ...a, "CƯỚC VÀO": 82e5 };
  await ghi("T11-26", [a]);
  const s = "T10-26", p = await xem(s, [b]);
  await khoa("2026-11");
  const r = await ap(kt, p, s);
  ok("M4 khóa sau khi xem", !r.data?.updated && cont(a["SỐ CONT"]).cuoc_goc === 55e5);
  ok("M4 xem lại báo khóa", dem(await xem(s, [b]), s).locked === 1);
});
await nhom("M5. Kiểm toàn đợt, phơi và kỳ chứng từ", async () => {
  const { updateEirAdvance, recordEirRefund, cancelEirRefund } = await import("../services/eirAdvance.service.js");
  const s = "T12-26", rows = Array.from({ length: 5 }, (_, i) => dong(i + 1, 12, { "NGÀY": "01/09/2026" }));
  const banPhoi = async () => (await gui(gd, wb({ [s]: sheet(rows, rieng) }))).data;
  await ap(gd, await banPhoi(), s);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i], so = row["SỐ CONT"], id = cont(so).id;
    row["PHƠI NÂNG HẠ"] = 9e5;
    const p = await banPhoi();
    const r = await ap(gd, p, s, { choices: { [s + "#" + (i + 2)]: { phoi: "EXCEL" } } });
    const batch = r.data.batch_id, adv = phoi(id).id;
    if (i === 0) updateEirAdvance(adv, { advance_amount: 125e4 }, kt);
    if (i === 1) tay(so, { cuoc_goc: 78e5 });
    if (i === 2) {
      recordEirRefund(adv, { refund_date: "2026-10-15", refund_amount: 3e5 }, kt);
      const ref = db.prepare("SELECT id FROM eir_refunds WHERE advance_id=?").get(adv);
      cancelEirRefund(ref.id, { reason: "nhập nhầm" }, kt);
      await khoa("2026-10");
    }
    if (i >= 3) {
      db.prepare("UPDATE import_batches SET notes=json_remove(notes,'$.sync.trip_versions') WHERE id=?").run(batch);
      if (i === 3) updateEirAdvance(adv, { advance_amount: 123e4 }, kt);
    }
    const hist = () => db.prepare("SELECT COUNT(*) n FROM eir_advance_history WHERE advance_id=?").get(adv).n;
    const n = hist(), u = await hoan(batch);
    if (i === 4) ok("M5 đợt cũ còn nguyên", u.ma === 200 && !phoi(id), u);
    else ok("M5 không mất lịch sử " + i, u.ma === (i === 2 ? 423 : 409) && phoi(id)?.id === adv && hist() === n, u);
  }
});
sv.close?.();
log(`KẾT QUẢ: ${dat} đạt, ${hong} hỏng`);
try {
  db.close?.();
  fs.rmSync(temp, { recursive: true, force: true });
} catch {
}
process.exit(hong ? 1 : 0);
