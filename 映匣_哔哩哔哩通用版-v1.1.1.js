// ==映匣脚本==
// @id bilibili-yingxia-generic
// @name 哔哩哔哩
// @version 1.1.1
// @author Bolinxxlin
// @description B站通用版：热门/番剧/国创/电影/电视剧/纪录片/综艺/分区排行、搜索、多P与番剧选集、DASH播放（画质菜单切换）+弹幕+字幕、扫码登录解锁1080P+
// ==/映匣脚本==

// 哔哩哔哩映匣通用版 v1.1.1（作者 Bolinxxlin）
// 走 B 站公开 Web 接口：热门、分区排行、番剧/影视索引、搜索、详情、播放。
// v1.1.1：修复扫码登录真机问题——二维码图加大留白（防海报居中裁切切掉码边）、
// 补同机截图扫码路径、详情集名改明确刷新引导且点集名可直接刷新登录状态。
// v1.1.0：播放改 DASH（映匣宿主转 HLS 字节区间，画质菜单按档切换），附弹幕与 BCC 字幕；
// DASH 不可用时回退 MP4 多画质，再不行回退单档。匿名 DASH 最高约 480P/720P（以服务器返回为准），
// 「账号登录」分类扫码登录后可解锁 1080P+（大会员内容仍需大会员，只标注不绕过）。
// 登录 Cookie 存脚本 local 并以显式 Cookie 头发送（不依赖宿主 cookie 罐扩展，四端一致）。
// ext 可选 JSON：{"qn":80} 清晰度偏好（MP4 回退时用）；{"sessdata":"..."} 或 {"cookie":"SESSDATA=..."} 自填登录态（扫码登录优先）。

const API = "https://api.bilibili.com";
const PASSPORT = "https://passport.bilibili.com";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const GROUP = "bilibili_yingxia";

let EXT_QN = 80;
let EXT_COOKIE = "";
let buvidCache = "";

const CLASSES = [
  { type_id: "popular", type_name: "热门" },
  { type_id: "pgc1", type_name: "番剧" },
  { type_id: "pgc4", type_name: "国创" },
  { type_id: "pgc2", type_name: "电影" },
  { type_id: "pgc5", type_name: "电视剧" },
  { type_id: "pgc3", type_name: "纪录片" },
  { type_id: "pgc7", type_name: "综艺" },
  { type_id: "rank0", type_name: "全站排行" },
  { type_id: "rank1", type_name: "动画" },
  { type_id: "rank4", type_name: "游戏" },
  { type_id: "rank181", type_name: "影视" },
  { type_id: "rank5", type_name: "娱乐" },
  { type_id: "rank36", type_name: "科技" },
  { type_id: "rank3", type_name: "音乐" },
  { type_id: "rank160", type_name: "生活" },
  { type_id: "bili_login", type_name: "账号登录" },
];

function diagVod(title, detail) {
  return {
    vod_id: "bili_diag_" + Math.random().toString(36).slice(2, 8),
    vod_name: "⚠ " + title,
    vod_pic: "",
    vod_remarks: detail || "",
    vod_content: detail || "",
    vod_play_from: "诊断",
    vod_play_url: "无法播放$bili_diag_play",
  };
}

function diagList(title, detail) {
  return JSON.stringify({ list: [diagVod(title, detail)], page: 1, pagecount: 1, limit: 1, total: 1 });
}

function stripTags(s) {
  return String(s || "").replace(/<[^>]*>/g, "").trim();
}

function fmtNum(n) {
  n = Number(n) || 0;
  if (n >= 100000000) return (n / 100000000).toFixed(1) + "亿";
  if (n >= 10000) return (n / 10000).toFixed(1) + "万";
  return String(n);
}

function fmtDur(sec) {
  sec = Number(sec) || 0;
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return (h > 0 ? h + ":" : "") + mm + ":" + String(s).padStart(2, "0");
}

function picUrl(p) {
  p = String(p || "");
  if (p.startsWith("//")) return "https:" + p;
  if (p.startsWith("http://")) return "https://" + p.slice(7);
  return p;
}

function localGet(key) {
  try { return local.get(GROUP, key) || ""; } catch (e) { return ""; }
}
function localSet(key, value) {
  try { local.set(GROUP, key, String(value)); } catch (e) { /* 忽略 */ }
}
function localDel(key) {
  try { local.delete(GROUP, key); } catch (e) { /* 忽略 */ }
}

// 登录 Cookie 优先级：扫码登录存的 > ext 自填 > 匿名（仅 buvid3）
function loginCookie() {
  return localGet("cookie") || EXT_COOKIE || "";
}

async function cookieHeader() {
  const b3 = await getBuvid();
  const parts = ["buvid3=" + b3];
  const c = loginCookie();
  if (c) parts.push(c);
  return parts.join("; ");
}

async function getBuvid() {
  if (buvidCache) return buvidCache;
  try {
    const saved = localGet("buvid");
    if (saved) {
      const obj = JSON.parse(saved);
      if (obj && obj.b3 && Date.now() - (obj.ts || 0) < 86400000) { buvidCache = obj.b3; return buvidCache; }
    }
  } catch (e) { /* 忽略缓存异常 */ }
  const r = await req(API + "/x/frontend/finger/spi", { headers: { "User-Agent": UA }, timeout: 10000 });
  const j = JSON.parse(r.content || "{}");
  const b3 = j && j.data && j.data.b_3;
  if (!b3) throw new Error("获取 buvid 失败（HTTP " + r.code + "）");
  buvidCache = b3;
  localSet("buvid", JSON.stringify({ b3, ts: Date.now() }));
  return buvidCache;
}

// 原始请求：不按业务 code 抛错，返回 {http, headers, json}（登录 poll / nav 需要看 code 与 set-cookie）
async function rawGet(url, timeout) {
  const r = await req(url, {
    headers: { "User-Agent": UA, Referer: "https://www.bilibili.com/", Cookie: await cookieHeader() },
    timeout: timeout || 10000,
  });
  if (!r || r.code === 0) throw new Error("网络请求失败（" + ((r && r.error) || "无响应") + "）");
  let j;
  try { j = JSON.parse(r.content || "{}"); } catch (e) { throw new Error("接口返回非 JSON（HTTP " + r.code + "）"); }
  return { http: r.code, headers: r.headers || {}, json: j };
}

async function apiGet(path) {
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { json: j } = await rawGet(API + path, 10000);
      if (j.code !== 0) {
        if (j.code === -352) throw new Error("B站风控校验未通过（-352），多为当前网络/IP 被限流，请稍后重试或换网络");
        if (j.code === -101) throw new Error("B站接口返回 -101：账号未登录（登录 Cookie 可能已过期，请到「账号登录」重新扫码）");
        throw new Error("B站接口返回 " + j.code + "：" + (j.message || "未知错误"));
      }
      return j.data !== undefined ? j.data : j.result;
    } catch (e) {
      lastErr = e;
      if (attempt === 0) buvidCache = ""; // 失败后刷新 buvid 再试一次
    }
  }
  throw lastErr;
}

// 登录状态：有 Cookie 时问 nav 确认（过期自动清除），返回 {logged, uname, mid}
async function loginStatus() {
  if (!loginCookie()) return { logged: false, uname: "", mid: 0 };
  try {
    const { json: j } = await rawGet(API + "/x/web-interface/nav", 8000);
    if (j.code === 0 && j.data && j.data.isLogin) {
      const uname = j.data.uname || "";
      localSet("uname", uname);
      return { logged: true, uname, mid: j.data.mid || 0 };
    }
    if (j.code === -101) { localDel("cookie"); localDel("uname"); }
  } catch (e) { /* nav 失败时按本地记录显示，不清 Cookie */ }
  const uname = localGet("uname");
  return { logged: true, uname, mid: 0 };
}

function loginRemark(st) {
  return st && st.logged
    ? "已登录" + (st.uname ? "：" + st.uname : "") + "（可1080P+）"
    : "匿名播放（最高约480P/720P，扫码登录可1080P+）";
}

// 登录二维码图：qzone=24 模块大留白，模块区约占图宽 54%（实测），海报居中裁切后仍完整且留静区；
// ecc=Q（约 25% 纠错）容忍详情页中央播放按钮遮挡。size=480 保证小海报下模块仍清晰。
function qrPicUrl(loginUrl) {
  return "https://api.qrserver.com/v1/create-qr-code/?size=480x480&qzone=24&ecc=Q&data=" + encodeURIComponent(loginUrl);
}

const LOGIN_STEPS =
  "同机登录（就在这台手机上）：先截图保存二维码（点开本条目后详情页的码更大）→ 打开 B站 App「扫一扫」→ 选相册里的截图 → 点「确认登录」→ 回映匣点下方集名刷新。" +
  "双机登录：电视/平板显示二维码，手机 B站 App 直接扫码确认，再点下方集名刷新。二维码约 3 分钟有效，过期返回「账号登录」分类重新生成。";

// 轮询一次扫码状态；扫码确认成功时写入登录 Cookie。返回 {name, content, playMsg}
async function pollLogin(key) {
  const { headers, json: j } = await rawGet(PASSPORT + "/x/passport-login/web/qrcode/poll?qrcode_key=" + encodeURIComponent(key), 8000);
  const d = j.data || {};
  if (j.code !== 0) {
    return {
      name: "扫码登录B站",
      content: "登录状态查询失败：passport 接口返回 " + j.code + "：" + (j.message || "未知错误") + "。请返回「账号登录」分类重试。",
      playMsg: "登录状态查询失败（" + j.code + "），请返回「账号登录」分类重试",
    };
  }
  if (d.code === 0) {
    const setCookie = [].concat(headers["set-cookie"] || []).join("; ");
    const hay = setCookie + " " + (d.url || "");
    const pick = (n) => { const m = hay.match(new RegExp(n + "=([^;\\s]+)")); return m ? m[1] : ""; };
    const sess = pick("SESSDATA"), jct = pick("bili_jct"), uid = pick("DedeUserID");
    if (sess) {
      localSet("cookie", "SESSDATA=" + sess + (jct ? "; bili_jct=" + jct : "") + (uid ? "; DedeUserID=" + uid : ""));
      const st = await loginStatus();
      const who = st.uname || ("UID " + (uid || st.mid));
      return {
        name: "登录成功",
        content: "已登录：" + who + "。现在播放可解锁 1080P+ DASH（大会员专享内容仍需大会员）。返回任意视频详情即可看到登录状态标注。",
        playMsg: "登录成功：" + who + "（1080P+ 已解锁，返回选集播放即可）",
      };
    }
    return {
      name: "扫码登录B站",
      content: "扫码已确认，但未取到登录 Cookie，请返回「账号登录」分类重新扫码。",
      playMsg: "扫码已确认但未取到登录 Cookie，请返回「账号登录」分类重新扫码",
    };
  }
  if (d.code === 86101) {
    return {
      name: "扫码登录B站",
      content: "尚未扫码。" + LOGIN_STEPS,
      playMsg: "尚未扫码：同机先截图保存二维码，用 B站 App 扫一扫选相册截图确认，再点我刷新",
    };
  }
  if (d.code === 86090) {
    return {
      name: "扫码登录B站",
      content: "已扫码，请在 B站 App 上点「确认登录」，然后点下方集名刷新登录状态。",
      playMsg: "已扫码：请在 B站 App 点「确认登录」，再点我刷新",
    };
  }
  if (d.code === 86038) {
    return {
      name: "扫码登录B站",
      content: "二维码已过期，请返回「账号登录」分类重新生成后扫码。",
      playMsg: "二维码已过期，请返回「账号登录」分类重新生成",
    };
  }
  return {
    name: "扫码登录B站",
    content: "登录状态：" + (d.message || ("code " + d.code)) + "。扫码确认后点下方集名刷新。",
    playMsg: "登录状态：" + (d.message || ("code " + d.code)) + "，扫码确认后再点我刷新",
  };
}

function ugcVod(v) {
  return {
    vod_id: v.bvid,
    vod_name: stripTags(v.title),
    vod_pic: picUrl(v.pic),
    vod_remarks: (v.owner && v.owner.name ? v.owner.name + " · " : "") + fmtNum(v.stat && v.stat.view) + "播放 · " + fmtDur(v.duration),
    vod_content: v.desc || "",
  };
}

function pgcVod(v) {
  return {
    vod_id: "pgc|" + v.season_id,
    vod_name: stripTags(v.title),
    vod_pic: picUrl(v.cover),
    vod_remarks: v.index_show || v.badge || "",
    vod_content: "",
  };
}

function savedQn() {
  const q = parseInt(localGet("qn"), 10);
  if ([16, 32, 64, 80, 112, 120].includes(q)) return q;
  return EXT_QN;
}

// 清晰度文案：优先 accept_description 对照表，去掉「高清/超清」等前缀得到稳定档名
function qualityLabel(q, descMap, height) {
  const desc = descMap && descMap[q];
  if (desc) {
    const clean = String(desc).replace(/^(高清|清晰|流畅|超清|真彩)\s*/, "").trim();
    if (clean) return clean;
  }
  const known = { 127: "8K", 126: "杜比视界", 125: "HDR", 120: "4K", 116: "1080P60", 112: "1080P+", 80: "1080P", 74: "720P60", 64: "720P", 32: "480P", 16: "360P" };
  return known[q] || (height > 0 ? height + "P" : "qn" + q);
}

function descMapOf(data) {
  const map = {};
  const qs = (data && data.accept_quality) || [];
  const ds = (data && data.accept_description) || [];
  qs.forEach((q, i) => { if (ds[i]) map[q] = ds[i]; });
  return map;
}

// B站 dash 条目 → 映匣 Representation（字段双写兼容：baseUrl/base_url、SegmentBase/segment_base）
function toRepresentation(item, descMap, isAudio) {
  if (!item) return null;
  const seg = item.SegmentBase || item.segment_base || {};
  const initialization = seg.Initialization || seg.initialization || "";
  const indexRange = seg.indexRange || seg.index_range || "";
  const urls = [item.baseUrl || item.base_url || ""].concat(item.backupUrl || item.backup_url || [])
    .filter((u) => typeof u === "string" && /^https?:\/\//.test(u));
  const id = Number(item.id);
  if (!id || !item.codecs || !initialization || !indexRange || !urls.length) return null;
  const rep = {
    id,
    codecs: String(item.codecs),
    urls,
    initialization: String(initialization),
    indexRange: String(indexRange),
    bandwidth: Number(item.bandwidth) || 0,
  };
  if (!isAudio) {
    rep.label = qualityLabel(id, descMap, Number(item.height) || 0);
    rep.width = Number(item.width) || 0;
    rep.height = Number(item.height) || 0;
    const fr = item.frameRate || item.frame_rate;
    if (fr) rep.frameRate = String(fr);
    rep.range = (id === 125 || id === 126) ? "PQ" : "SDR";
  }
  return rep;
}

function buildDash(data) {
  const dash = data && data.dash;
  if (!dash || !Array.isArray(dash.video)) return null;
  const descMap = descMapOf(data);
  const video = dash.video.map((v) => toRepresentation(v, descMap, false)).filter(Boolean);
  if (!video.length) return null;
  const audioItems = [];
  if (Array.isArray(dash.audio)) audioItems.push(...dash.audio);
  if (dash.dolby && dash.dolby.audio) audioItems.push(dash.dolby.audio);
  if (dash.flac && dash.flac.audio) audioItems.push(dash.flac.audio);
  const audio = audioItems.map((a) => toRepresentation(a, descMap, true)).filter(Boolean);
  const duration = Number(dash.duration) || Math.round((Number(data.timelength) || 0) / 1000);
  return { video, audio, duration };
}

async function fetchSubs(aid, bvid, cid) {
  try {
    const q = aid ? ("aid=" + aid) : ("bvid=" + encodeURIComponent(bvid));
    const { json: j } = await rawGet(API + "/x/player/v2?" + q + "&cid=" + cid, 10000);
    const subs = (j && j.data && j.data.subtitle && j.data.subtitle.subtitles) || [];
    return subs.slice(0, 8).map((s) => {
      let url = String(s.subtitle_url || "");
      if (url.startsWith("//")) url = "https:" + url;
      return { name: s.lan_doc || s.lan || "字幕", url, lang: s.lan || "", format: "bcc" };
    }).filter((s) => /^https?:\/\//.test(s.url));
  } catch (e) {
    return []; // 字幕失败不影响播放
  }
}

function playHeaders() {
  return { "User-Agent": UA, Referer: "https://www.bilibili.com/" };
}

const spider = {
  async init(ext) {
    try {
      const e = typeof ext === "string" && ext.trim() ? JSON.parse(ext) : ext;
      if (e && e.qn) EXT_QN = parseInt(e.qn, 10) || 80;
      if (e) {
        if (e.cookie) EXT_COOKIE = String(e.cookie);
        else if (e.sessdata || e.SESSDATA) EXT_COOKIE = "SESSDATA=" + (e.sessdata || e.SESSDATA);
      }
    } catch (err) { /* ext 非 JSON 时忽略 */ }
    return "{}";
  },

  async home(filter) {
    const filters = {};
    const qnFilter = { key: "qn", name: "清晰度偏好", value: [
      { n: "最高档（DASH自动）", v: "80" }, { n: "720P", v: "64" }, { n: "480P", v: "32" }, { n: "360P", v: "16" },
    ] };
    for (const c of CLASSES) {
      if (c.type_id === "bili_login") continue;
      filters[c.type_id] = [qnFilter];
    }
    for (const id of ["pgc1", "pgc4", "pgc2", "pgc5", "pgc3", "pgc7"]) {
      filters[id].push({ key: "is_finish", name: "状态", value: [
        { n: "全部", v: "-1" }, { n: "连载中", v: "0" }, { n: "已完结", v: "1" },
      ] });
    }
    return JSON.stringify({ class: CLASSES, filters });
  },

  async homeVod() {
    try {
      const data = await apiGet("/x/web-interface/popular?pn=1&ps=12");
      const list = (data.list || []).map(ugcVod);
      if (!list.length) return diagList("热门列表为空", "B站热门接口未返回内容，请稍后重试");
      return JSON.stringify({ list });
    } catch (e) {
      return diagList("热门加载失败", String(e.message || e));
    }
  },

  async category(tid, pg, filter, extend) {
    pg = Math.max(1, parseInt(pg, 10) || 1);
    extend = extend || {};
    if (extend.qn) localSet("qn", String(extend.qn));
    try {
      if (tid === "bili_login") {
        const st = await loginStatus();
        const { json: j } = await rawGet(PASSPORT + "/x/passport-login/web/qrcode/generate", 10000);
        if (j.code !== 0 || !j.data || !j.data.qrcode_key) {
          return diagList("生成登录二维码失败", "passport 接口返回 " + j.code + "：" + (j.message || "未知错误"));
        }
        const key = j.data.qrcode_key;
        const loginUrl = j.data.url || "";
        localSet("qr_" + key, loginUrl);
        const list = [{
          vod_id: "bili_login:" + key,
          vod_name: "扫码登录B站",
          vod_pic: qrPicUrl(loginUrl),
          vod_remarks: st.logged ? ("已登录：" + (st.uname || "") + "（扫码可切换账号）") : "同机先截图扫码，确认后点开本条目",
          vod_content: LOGIN_STEPS,
        }];
        if (st.logged) {
          list.push({
            vod_id: "bili_logout",
            vod_name: "退出登录",
            vod_pic: "",
            vod_remarks: "当前账号：" + (st.uname || ("UID " + st.mid)),
            vod_content: "点开后退出当前 B站 登录，恢复匿名播放。",
          });
        }
        return JSON.stringify({ list, page: 1, pagecount: 1, limit: list.length, total: list.length });
      }
      if (tid === "popular") {
        const data = await apiGet("/x/web-interface/popular?pn=" + pg + "&ps=20");
        const list = (data.list || []).map(ugcVod);
        if (!list.length) return diagList("热门第" + pg + "页为空", "可能已到最后一页或接口临时无数据");
        return JSON.stringify({ list, page: pg, pagecount: pg + 1, limit: 20, total: pg * 20 + 20 });
      }
      if (tid.startsWith("rank")) {
        if (pg > 1) return diagList("排行只有一页", "分区排行固定展示前100名，没有下一页");
        const rid = tid.slice(4);
        const data = await apiGet("/x/web-interface/ranking/v2?rid=" + rid + "&type=all");
        const list = (data.list || []).map(ugcVod);
        if (!list.length) return diagList("排行列表为空", "该分区排行暂无数据");
        return JSON.stringify({ list, page: 1, pagecount: 1, limit: list.length, total: list.length });
      }
      if (tid.startsWith("pgc")) {
        const st = tid.slice(3);
        const fin = extend.is_finish !== undefined ? extend.is_finish : "-1";
        const q = "/pgc/season/index/result?season_version=-1&area=-1&is_finish=" + fin +
          "&copyright=-1&season_status=-1&season_month=-1&year=-1&style_id=-1&order=3&st=1&sort=0&page=" + pg +
          "&season_type=" + st + "&pagesize=20&type=1";
        const data = await apiGet(q);
        const list = (data.list || []).map(pgcVod);
        if (!list.length) return diagList("该分类第" + pg + "页为空", "可能已到最后一页");
        return JSON.stringify({ list, page: pg, pagecount: pg + 1, limit: 20, total: pg * 20 + 20 });
      }
      return diagList("未知分类 " + tid, "分类不存在，请返回首页重新选择");
    } catch (e) {
      return diagList("分类加载失败", String(e.message || e));
    }
  },

  async detail(ids) {
    const id = String(Array.isArray(ids) ? ids[0] : ids || "");
    try {
      if (id === "bili_logout") {
        localDel("cookie");
        localDel("uname");
        return JSON.stringify({ list: [{
          vod_id: id, vod_name: "退出登录", vod_pic: "",
          vod_remarks: "已退出",
          vod_content: "已退出 B站 登录，恢复匿名播放（最高约 480P/720P）。需要 1080P+ 时到「账号登录」分类重新扫码。",
          vod_play_from: "账号", vod_play_url: "已退出$bili_logout",
        }] });
      }
      if (id.startsWith("bili_login:")) {
        const key = id.slice("bili_login:".length);
        const loginUrl = localGet("qr_" + key);
        const pic = loginUrl ? qrPicUrl(loginUrl) : "";
        const r = await pollLogin(key);
        return JSON.stringify({ list: [{
          vod_id: id, vod_name: r.name, vod_pic: pic,
          vod_remarks: "扫码确认后点下方集名刷新",
          vod_content: r.content,
          vod_play_from: "账号", vod_play_url: "扫码确认后点我刷新登录状态$" + id,
        }] });
      }
      if (id.startsWith("pgc|")) {
        const sid = id.slice(4);
        const data = await apiGet("/pgc/view/web/season?season_id=" + sid);
        const eps = data.episodes || [];
        if (!eps.length) return diagList("该番剧无集数信息", "season_id=" + sid + " 未返回剧集，可能是地区限制或已下架");
        const play = eps.map((ep) => {
          const badge = ep.badge || "";
          const locked = /会员|付费|限免/.test(badge) ? "（" + badge + "）" : "";
          const name = (ep.title ? "第" + ep.title + "话" : "第" + (ep.index || "") + "话") +
            (ep.long_title ? " " + ep.long_title : "") + locked;
          return name.replace(/[$#]/g, " ") + "$pgc|" + ep.id + "|" + ep.cid + "|" + (ep.aid || "");
        }).join("#");
        const st = await loginStatus();
        const vod = {
          vod_id: id,
          vod_name: stripTags(data.title),
          vod_pic: picUrl(data.cover),
          vod_remarks: ((data.new_ep && data.new_ep.desc) || "") + " · " + loginRemark(st),
          vod_content: stripTags(data.evaluate || ""),
          vod_actor: stripTags(data.actors || "").replace(/\n/g, " "),
          vod_director: stripTags(data.staff || "").replace(/\n/g, " "),
          vod_play_from: "B站番剧",
          vod_play_url: play,
        };
        return JSON.stringify({ list: [vod] });
      }
      const data = await apiGet("/x/web-interface/view?bvid=" + encodeURIComponent(id));
      const pages = data.pages && data.pages.length ? data.pages : [{ cid: data.cid, part: data.title, page: 1 }];
      const play = pages.map((p, i) => {
        const name = pages.length > 1 ? ("P" + (p.page || i + 1) + " " + (p.part || "")) : "正片";
        return name.replace(/[$#]/g, " ") + "$ugc|" + id + "|" + p.cid + "|" + (data.aid || "");
      }).join("#");
      const st = await loginStatus();
      const vod = {
        vod_id: id,
        vod_name: stripTags(data.title),
        vod_pic: picUrl(data.pic),
        vod_remarks: fmtNum(data.stat && data.stat.view) + "播放 · " + fmtDur(data.duration) + " · " + loginRemark(st),
        vod_content: data.desc || "",
        vod_actor: (data.owner && data.owner.name) || "",
        vod_play_from: "B站",
        vod_play_url: play,
      };
      return JSON.stringify({ list: [vod] });
    } catch (e) {
      return diagList("详情加载失败", String(e.message || e));
    }
  },

  async search(wd, quick, pg) {
    pg = Math.max(1, parseInt(pg, 10) || 1);
    const kw = encodeURIComponent(String(wd || "").trim());
    if (!kw) return diagList("搜索词为空", "请输入关键词再搜索");
    try {
      const [bangumi, ft, video] = await Promise.all([
        apiGet("/x/web-interface/search/type?search_type=media_bangumi&keyword=" + kw + "&page=" + pg).catch(() => null),
        apiGet("/x/web-interface/search/type?search_type=media_ft&keyword=" + kw + "&page=" + pg).catch(() => null),
        apiGet("/x/web-interface/search/type?search_type=video&keyword=" + kw + "&page=" + pg),
      ]);
      const list = [];
      for (const r of ((bangumi && bangumi.result) || [])) {
        list.push({ vod_id: "pgc|" + r.season_id, vod_name: stripTags(r.title), vod_pic: picUrl(r.cover), vod_remarks: "番剧 · " + (r.index_show || ""), vod_content: stripTags(r.desc || "") });
      }
      for (const r of ((ft && ft.result) || [])) {
        list.push({ vod_id: "pgc|" + r.season_id, vod_name: stripTags(r.title), vod_pic: picUrl(r.cover), vod_remarks: "影视 · " + (r.index_show || ""), vod_content: stripTags(r.desc || "") });
      }
      for (const r of ((video && video.result) || [])) {
        list.push({ vod_id: r.bvid, vod_name: stripTags(r.title), vod_pic: picUrl(r.pic), vod_remarks: (r.author || "") + " · " + fmtNum(r.play) + "播放", vod_content: stripTags(r.description || "") });
      }
      if (!list.length) return diagList("没有搜到「" + wd + "」", "换个关键词试试，或检查网络");
      return JSON.stringify({ list, page: pg, pagecount: pg + 1, limit: list.length, total: list.length });
    } catch (e) {
      return diagList("搜索失败", String(e.message || e));
    }
  },

  async play(flag, id) {
    const parts = String(id || "").split("|");
    if (String(id || "").startsWith("bili_login:")) {
      // 账号条目点集名即刷新：轮询一次扫码状态，确认成功时写入登录 Cookie，结果以诊断文案显示
      try {
        const r = await pollLogin(String(id).slice("bili_login:".length));
        return JSON.stringify({ parse: 0, url: "", errMsg: r.playMsg });
      } catch (e) {
        return JSON.stringify({ parse: 0, url: "", errMsg: "刷新登录状态失败：" + String(e.message || e) });
      }
    }
    if (id === "bili_logout") {
      return JSON.stringify({ parse: 0, url: "", errMsg: "已退出登录：恢复匿名播放，需要 1080P+ 时到「账号登录」分类重新扫码" });
    }
    const kind = parts[0], keyId = parts[1], cid = parts[2], aid = parts[3] || "";
    if ((kind !== "ugc" && kind !== "pgc") || !cid) {
      return JSON.stringify({ parse: 0, url: "", errMsg: "无法识别的播放标识：" + id });
    }
    const danmaku = "https://api.bilibili.com/x/v2/dm/web/seg.so?type=1&oid=" + cid;
    const basePath = kind === "ugc"
      ? "/x/player/playurl?bvid=" + keyId + "&cid=" + cid
      : "/pgc/player/web/playurl?ep_id=" + keyId + "&cid=" + cid;
    try {
      const subsPromise = fetchSubs(aid, kind === "ugc" ? keyId : "", cid);
      // 1) DASH（fnval=4048：DASH+HDR+4K+杜比音频+杜比视界+8K+AV1）
      const data = await apiGet(basePath + "&qn=127&fnval=4048&fourk=1");
      const dash = buildDash(data);
      const subs = await subsPromise;
      const extra = { danmaku };
      if (subs.length) extra.subs = subs;
      if (dash) {
        const top = dash.video.slice().sort((a, b) => (b.id - a.id) || (b.bandwidth - a.bandwidth))[0];
        const logged = !!loginCookie();
        return JSON.stringify(Object.assign({
          parse: 0,
          url: top.urls[0],
          dash,
          duration: dash.duration || undefined,
          header: playHeaders(),
          msg: "DASH 最高 " + top.label + (logged ? "（已登录）" : "（匿名，扫码登录可1080P+）"),
        }, extra));
      }
      // 2) MP4 多画质回退：按 accept_quality 逐档请求，凑满 4 个不同档位即停
      // （匿名时高档会被服务器统一降档，去重后继续往低档取，避免只剩单档）
      const descMap = descMapOf(data);
      let tiers = ((data && data.accept_quality) || []).filter((q) => q >= 16 && q <= 120);
      if (!tiers.length) tiers = [80, 64, 32, 16];
      const seen = {};
      const values = [];
      for (const qn of tiers) {
        if (values.length >= 4) break;
        try {
          const d = await apiGet(basePath + "&qn=" + qn + "&fnval=1&fourk=1");
          const durl = (d && d.durl) || [];
          const q = Number(d && d.quality) || qn;
          if (durl.length && durl[0].url && !seen[q]) {
            seen[q] = 1;
            values.push({ n: qualityLabel(q, descMap, 0), v: durl[0].url, q });
          }
        } catch (e) { /* 单档失败继续下一档 */ }
      }
      if (values.length) {
        values.sort((a, b) => b.q - a.q);
        const duration = Math.round((Number(data && data.timelength) || 0) / 1000);
        return JSON.stringify(Object.assign({
          parse: 0,
          url: { values: values.map((x) => ({ n: x.n, v: x.v })), position: 0 },
          duration: duration || undefined,
          header: playHeaders(),
        }, extra));
      }
      // 3) 单档兜底
      const d = await apiGet(basePath + "&qn=" + savedQn() + "&fnval=1&fourk=1");
      const durl = (d && d.durl) || [];
      if (!durl.length || !durl[0].url) {
        const preview = data && (data.is_preview || data.can_watch_reason);
        return JSON.stringify({ parse: 0, url: "", errMsg: preview ? "该集为会员/付费内容（服务器只给试看或拒绝），本脚本不绕过" : "B站未返回播放地址（可能是会员/付费内容或地区限制），匿名最高约480P/720P，扫码登录可1080P+" });
      }
      return JSON.stringify(Object.assign({
        parse: 0,
        url: durl[0].url,
        header: playHeaders(),
        msg: "实际清晰度 " + qualityLabel(Number(d.quality) || savedQn(), descMap, 0),
      }, extra));
    } catch (e) {
      return JSON.stringify({ parse: 0, url: "", errMsg: "播放失败：" + String(e.message || e) });
    }
  },
};

export default spider;
