export default {
  async fetch(request, env, ctx) {
    return new Response("仅Cron定时任务，HTTP访问不执行业务", {status: 200});
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      main(env).catch(err => {
        console.error("❌ main函数顶层异常:", err);
      })
    );
  }
};

// 全部HTTPS备用API列表，移除http源
const API_URLS = [
  "https://60s.crystelf.top/v2/60s",
  "https://api.elysiayanyu.top/v2/60s",
  "https://api.cczo.cc/60s/v2/60s",
  "https://60s.zellon.top/v2/60s",
  "https://60s.superjeason.qzz.io/v2/60s"
];

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36"
};

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function tryFetchNews(url) {
  try {
    const resp = await fetch(url, { 
      headers: HEADERS, 
      signal: AbortSignal.timeout(12000) 
    });
    if (!resp.ok) {
      return [null, `HTTP ${resp.status}`];
    }
    const data = await resp.json();
    const newsData = data.data;
    if (!newsData || typeof newsData !== "object") {
      return [null, "缺少data字段或类型错误"];
    }
    const newsList = newsData.news;
    if (!Array.isArray(newsList) || newsList.length === 0) {
      return [null, "news列表为空或类型错误"];
    }
    if (newsData.weiyu && !newsData.tip) {
      newsData.tip = newsData.weiyu;
    }
    return [newsData, null];
  } catch (err) {
    return [null, err.message];
  }
}

async function getNewsData() {
  const errors = [];
  for (let idx = 0; idx < API_URLS.length; idx++) {
    const url = API_URLS[idx];
    console.log(`🔄 尝试 API #${idx+1}: ${url}`);
    const [newsData, err] = await tryFetchNews(url);
    if (newsData) {
      console.log(`✅ 成功从 ${url} 获取新闻，共 ${newsData.news.length} 条`);
      return [newsData, null];
    }
    const errMsg = `API #${idx+1} (${url}) 失败: ${err}`;
    console.log(`❌ ${errMsg}`);
    errors.push(errMsg);
  }
  const errorSummary = "所有新闻源均不可用。\n" + errors.join("\n");
  console.log(`❌ ${errorSummary}`);
  return [null, errorSummary];
}

function buildNewsText(newsData) {
  if (!newsData) return "";
  const date = newsData.date || "";
  const weiyu = (newsData.tip || newsData.weiyu || "").replace(/^【微语】/, "").trim();
  const newsList = Array.isArray(newsData.news) ? newsData.news : [];
  let text = `📰 【每日早报】${date}\n`;
  text += "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n";
  for (let i = 0; i < newsList.length; i++) {
    let item = String(newsList[i]);
    item = item.replace(/^\d+、/, "").replace(/；$/, "").trim();
    text += `🔹 ${i+1}、${item}\n\n`;
  }
  text += "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n";
  if (weiyu) {
    text += `💬 【微语】${weiyu}`;
  } else {
    text += "💬 【微语】今日无特别微语，愿你保持好心情~";
  }
  return text;
}

async function sendTextToWecom(text, webhookUrl, retries = 3) {
  const payload = {
    msgtype: "text",
    text: { content: text }
  };
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      console.log(`📤 发送尝试 ${attempt}/${retries}...`);
      const resp = await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(12000)
      });
      const result = await resp.json();
      if (result.errcode === 0) {
        console.log("✅ 企业微信文字推送成功！");
        return [true, null];
      }
      const errMsg = `推送失败，错误码: ${result.errcode}, ${result.errmsg||""}`;
      console.log(`❌ ${errMsg}`);
      if ([93000,93001].includes(result.errcode) || attempt === retries) {
        return [false, errMsg];
      }
      const waitMs = (2 ** attempt) * 1000;
      console.log(`⏳ 等待 ${waitMs/1000}s 后重试`);
      await sleep(waitMs);
    } catch (err) {
      const errMsg = err.message;
      console.log(`❌ ${errMsg} (尝试 ${attempt}/${retries})`);
      if (attempt === retries) return [false, errMsg];
      const waitMs = (2 ** attempt) * 1000;
      console.log(`⏳ 等待 ${waitMs/1000}s 后重试`);
      await sleep(waitMs);
    }
  }
  return [false, "重试次数用尽"];
}

async function main(env) {
  const webhook = env.WECHAT_WEBHOOK;
  if (!webhook) {
    console.error("❌ 未配置环境变量 WECHAT_WEBHOOK");
    return;
  }
  console.log("🚀 开始执行每日新闻推送...");
  const [newsData, errorSummary] = await getNewsData();
  if (newsData) {
    const newsText = buildNewsText(newsData);
    console.log(`✅ 成功构造 ${newsData.news.length} 条新闻早报`);
    const [success, errMsg] = await sendTextToWecom(newsText, webhook);
    if (!success) {
      console.log(`❌ 新闻发送最终失败: ${errMsg}`);
      const errorNotice = `⚠️ 新闻获取成功，但发送失败\n\n${errMsg}`;
      console.log("📤 尝试发送错误通知……");
      await sendTextToWecom(errorNotice, webhook, 2).catch(e=>console.error("❌发送错误通知失败：",e));
    }
  } else {
    console.log("❌ 获取新闻数据失败");
    const errorNotice = `⚠️ 新闻推送失败\n\n${errorSummary.slice(0,200)}${errorSummary.length>200?"……":""}`;
    console.log("📤 尝试发送错误通知……");
    await sendTextToWecom(errorNotice, webhook, 2).catch(e=>console.error("❌发送错误通知失败：",e));
  }
  console.log("✅ 执行完成");
}
