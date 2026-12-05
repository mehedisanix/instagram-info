const TARGET_API_URL = "https://i.instagram.com/api/v1/users/web_profile_info/";
const DEFAULT_ADMIN_PASSWORD = "5274100";
const KV_STATE_KEY = "instagram_profile_worker_state_v1";

const CREDITS = {
  Api_Owner: "@MehediSanix",
  Developer: "@XrootCodeX",
  Telegram: "@CobraX_Expire"
};

const MEMORY_STATE = {
  apiEnabled: true
};

export default {
  async fetch(request, env, ctx) {
    const urlObj = new URL(request.url);
    const pathname = urlObj.pathname;

    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Accept, x-admin-password"
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const jsonResponse = (data, status = 200) =>
      new Response(JSON.stringify(data, null, 2), {
        status,
        headers: {
          "Content-Type": "application/json; charset=UTF-8",
          "Cache-Control": "no-store",
          ...corsHeaders
        }
      });

    const htmlResponse = (html, status = 200) =>
      new Response(html, {
        status,
        headers: {
          "Content-Type": "text/html; charset=UTF-8",
          "Cache-Control": "no-store",
          ...corsHeaders
        }
      });

    const kv = env && env.API_KV ? env.API_KV : null;
    const adminPass = env && env.ADMIN_PASSWORD ? String(env.ADMIN_PASSWORD) : DEFAULT_ADMIN_PASSWORD;
    const state = await loadState(kv);

    // Admin Control UI
    if (pathname === "/admin" && request.method === "GET") {
      return htmlResponse(renderAdminHtml(state.apiEnabled, Boolean(kv)), 200);
    }

    // Admin API Endpoints
    if (pathname.startsWith("/admin/api/")) {
      const headerPass = request.headers.get("x-admin-password") || "";
      let bodyData = {};
      if (request.method === "POST") {
        try {
          bodyData = await request.json();
        } catch {
          bodyData = {};
        }
      }

      const authPass = headerPass || bodyData.password || "";
      if (!authPass || authPass !== adminPass) {
        return jsonResponse({
          status: "error",
          error: "ভুল অ্যাডমিন পাসওয়ার্ড।",
          ...CREDITS
        }, 401);
      }

      if (pathname === "/admin/api/toggle" && request.method === "POST") {
        state.apiEnabled = typeof bodyData.enabled === "boolean" ? bodyData.enabled : !state.apiEnabled;
        await saveState(kv, state);
        return jsonResponse({
          status: "success",
          apiEnabled: state.apiEnabled,
          storage: kv ? "Cloudflare KV" : "Memory",
          ...CREDITS
        }, 200);
      }

      return jsonResponse({
        status: "error",
        error: "Admin endpoint not found.",
        ...CREDITS
      }, 404);
    }

    // Permanent KV-backed API On/Off check
    if (!state.apiEnabled) {
      return jsonResponse({
        status: "disabled",
        message: "API সাময়িকভাবে বন্ধ রাখা হয়েছে। আপডেটের জন্য @CobraX_Empire চ্যানেলে যুক্ত থাকুন।",
        ...CREDITS
      }, 503);
    }

    // Extract username from ?username= or /<username>
    let username = urlObj.searchParams.get("username") || "";
    if (!username && request.method === "POST") {
      const ct = (request.headers.get("content-type") || "").toLowerCase();
      try {
        if (ct.includes("application/json")) {
          const body = await request.json();
          username = body?.username ?? "";
        } else if (ct.includes("application/x-www-form-urlencoded")) {
          const form = await request.formData();
          username = form.get("username") ?? "";
        }
      } catch {
        username = "";
      }
    }

    if (!username) {
      const cleanPath = pathname.replace(/^\/+|\/+$/g, "");
      if (cleanPath && !cleanPath.includes("/")) {
        username = decodeURIComponent(cleanPath);
      }
    }

    username = String(username || "")
      .replace(/^username\s*=\s*/i, "")
      .replace(/^@+/, "")
      .trim();

    if (!username) {
      return jsonResponse({
        status: "error",
        error: "Username parameter missing",
        usage: {
          query: "/?username=mehedisanix",
          path: "/mehedisanix"
        },
        ...CREDITS
      }, 400);
    }

    const endpoint = `${TARGET_API_URL}?username=${encodeURIComponent(username)}`;

    const headers = {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      "X-IG-App-ID": "936619743392459",
      "Accept": "application/json, text/plain, */*",
      "Accept-Language": "en-US,en;q=0.9",
      "Referer": "https://www.instagram.com/",
      "Origin": "https://www.instagram.com",
      "Sec-Fetch-Dest": "empty",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Site": "same-site"
    };

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30000);

      let igRes;
      try {
        igRes = await fetch(endpoint, {
          method: "GET",
          signal: controller.signal,
          headers
        });
      } finally {
        clearTimeout(timeoutId);
      }

      if (!igRes.ok) {
        return jsonResponse({
          status: "error",
          error: "Failed to fetch data",
          status_code: igRes.status,
          username,
          ...CREDITS
        }, igRes.status >= 400 && igRes.status < 600 ? igRes.status : 502);
      }

      let rawJson;
      try {
        rawJson = await igRes.json();
      } catch {
        return jsonResponse({
          status: "error",
          error: "Failed to parse response",
          username,
          ...CREDITS
        }, 502);
      }

      const user = rawJson?.data?.user;
      if (!user || typeof user !== "object") {
        return jsonResponse({
          status: "error",
          error: "User not found",
          username,
          ...CREDITS
        }, 404);
      }

      const edges = user?.edge_owner_to_timeline_media?.edges || [];
      const posts = edges.map((edge) => {
        const node = edge?.node || {};
        const captionEdges = node?.edge_media_to_caption?.edges || [];
        const captionText = captionEdges[0]?.node?.text || "No Caption";
        const shortcode = node?.shortcode || "";

        return {
          "Post ID": node?.id || "",
          "Caption": captionText,
          "Likes": node?.edge_liked_by?.count ?? 0,
          "Comments": node?.edge_media_to_comment?.count ?? 0,
          "Post URL": shortcode ? `https://www.instagram.com/p/${shortcode}/` : "",
          "Thumbnail": node?.display_url || "",
          "Type": node?.is_video ? "Video" : "Image"
        };
      });

      return jsonResponse({
        status: "success",
        "Profile Info": {
          "Username": user?.username || username,
          "Full Name": user?.full_name || "",
          "Bio": user?.biography || "",
          "Followers": user?.edge_followed_by?.count ?? 0,
          "Following": user?.edge_follow?.count ?? 0,
          "Total Posts": user?.edge_owner_to_timeline_media?.count ?? 0,
          "Profile Picture": user?.profile_pic_url_hd || user?.profile_pic_url || "",
          "Private Account": Boolean(user?.is_private)
        },
        "Recent Posts": posts,
        ...CREDITS
      }, 200);
    } catch (err) {
      return jsonResponse({
        status: "error",
        error: "Failed to fetch data",
        details: err && err.message ? err.message : String(err),
        username,
        ...CREDITS
      }, 502);
    }
  }
};

async function loadState(kv) {
  if (kv) {
    try {
      const saved = await kv.get(KV_STATE_KEY, { type: "json" });
      if (saved && typeof saved === "object" && typeof saved.apiEnabled === "boolean") {
        return { apiEnabled: saved.apiEnabled };
      }
    } catch {}
  }
  return { ...MEMORY_STATE };
}

async function saveState(kv, state) {
  MEMORY_STATE.apiEnabled = Boolean(state.apiEnabled);
  if (kv) {
    try {
      await kv.put(KV_STATE_KEY, JSON.stringify(MEMORY_STATE));
    } catch {}
  }
}

function renderAdminHtml(enabled, hasKv) {
  return `<!DOCTYPE html>
<html lang="bn">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Admin • ${CREDITS.Telegram}</title>
  <style>
    body { font-family: sans-serif; background: #0b0f17; color: #f1f5f9; padding: 24px; }
    .box { max-width: 420px; margin: 0 auto; background: #131b2b; padding: 20px; border-radius: 14px; border: 1px solid #24324d; }
    input, button { width: 100%; padding: 11px; margin-top: 10px; border-radius: 8px; border: none; font-size: 14px; }
    input { background: #0b0f17; color: #fff; border: 1px solid #334155; }
    button { background: #22c55e; color: #052e16; font-weight: 700; cursor: pointer; }
    .off { background: #ef4444; color: #fff; }
    .meta { font-size: 12px; color: #94a3b8; margin-top: 12px; }
  </style>
</head>
<body>
  <div class="box">
    <h3>API Control (${CREDITS.Telegram})</h3>
    <p class="meta">Owner: ${CREDITS.Api_Owner} | Dev: ${CREDITS.Developer} | Storage: ${hasKv ? "Cloudflare KV" : "Memory"}</p>
    <p>Status: <strong id="st">${enabled ? "ONLINE" : "OFFLINE"}</strong></p>
    <input type="password" id="pw" placeholder="Admin Password" />
    <button id="btn" class="${enabled ? "off" : ""}" onclick="toggle()">${enabled ? "Turn OFF API" : "Turn ON API"}</button>
    <div id="msg" class="meta"></div>
  </div>
  <script>
    async function toggle() {
      const password = document.getElementById("pw").value.trim();
      const res = await fetch("/admin/api/toggle", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-password": password },
        body: JSON.stringify({ password })
      });
      const data = await res.json();
      if (!res.ok) return alert(data.message || "Failed");
      const on = Boolean(data.apiEnabled);
      document.getElementById("st").textContent = on ? "ONLINE" : "OFFLINE";
      const btn = document.getElementById("btn");
      btn.textContent = on ? "Turn OFF API" : "Turn ON API";
      btn.className = on ? "off" : "";
      document.getElementById("msg").textContent = "Saved to " + data.storage;
    }
  </script>
</body>
</html>`;
}
