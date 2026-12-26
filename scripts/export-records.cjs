#!/usr/bin/env node
/**
 * 从 OpenMAIC 数据库导出「学习记录」静态页，落到 public/records/<stageId>.html。
 * 页面内含：课程总结卡、可点击重听的场景列表、测验作答与解析、讲解全文、生成过程、课堂时间线。
 *
 * 用法：node scripts/export-records.cjs [stageId ...]   （不传则导出全部课程）
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const PSQL = process.env.OPENMAIC_PSQL || 'E:\\pg16\\pgsql\\bin\\psql.exe';
const DB_URL =
  process.env.OPENMAIC_PSQL_URL || 'postgres://openmaic:openmaic-dev@127.0.0.1:5432/openmaic';
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'public', 'records');

function sql(query) {
  const out = execFileSync(PSQL, ['-t', '-A', '-v', 'ON_ERROR_STOP=1', '-c', query, DB_URL], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  return out.trim();
}

const esc = (s) =>
  String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const stripHtml = (s) =>
  String(s || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const fmt = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso || '');
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

const norm = (v) => String(v || '').split(/[,，\s]+/).filter(Boolean).sort().join('');
const TYPE_LABEL = { slide: '讲解', quiz: '测验', interactive: '互动模拟', pbl: '项目实战' };

const inline = (s) =>
  esc(s)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');

// 极简 Markdown 渲染（标题/加粗/列表/表格/引用/分隔线/段落），用于提交正文
function renderMd(md) {
  const src = String(md || '').replace(/\r\n/g, '\n');
  const lines = src.split('\n');
  const out = [];
  const isRow = (l) => /^\s*\|.*\|\s*$/.test(l);
  const isSep = (l) => /^\s*\|[\s:|-]+\|\s*$/.test(l);
  const cells = (l) =>
    l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
  let i = 0;
  let para = [];
  let list = null; // { type:'ul'|'ol', items:[] }
  const flushPara = () => {
    if (para.length) {
      out.push(`<p>${para.map(inline).join('<br />')}</p>`);
      para = [];
    }
  };
  const flushList = () => {
    if (list) {
      out.push(`<${list.type}>${list.items.map((t) => `<li>${inline(t)}</li>`).join('')}</${list.type}>`);
      list = null;
    }
  };
  const flushAll = () => {
    flushPara();
    flushList();
  };
  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trimEnd();
    if (!line.trim()) {
      flushAll();
      i += 1;
      continue;
    }
    // 表格
    if (isRow(line) && i + 1 < lines.length && isSep(lines[i + 1])) {
      flushAll();
      const head = cells(line);
      i += 2;
      const body = [];
      while (i < lines.length && isRow(lines[i])) {
        body.push(cells(lines[i]));
        i += 1;
      }
      out.push(
        `<div class="mdtable"><table><thead><tr>${head
          .map((c) => `<th>${inline(c)}</th>`)
          .join('')}</tr></thead><tbody>${body
          .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table></div>`,
      );
      continue;
    }
    // 分隔线
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      flushAll();
      out.push('<hr />');
      i += 1;
      continue;
    }
    // 标题
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      flushAll();
      const lv = Math.min(6, h[1].length + 2);
      out.push(`<h${lv}>${inline(h[2])}</h${lv}>`);
      i += 1;
      continue;
    }
    // 引用
    if (/^\s*>\s?/.test(line)) {
      flushAll();
      out.push(`<blockquote>${inline(line.replace(/^\s*>\s?/, ''))}</blockquote>`);
      i += 1;
      continue;
    }
    // 列表
    const ul = /^(\s*)[-*+]\s+(.*)$/.exec(raw);
    const ol = /^(\s*)\d+[.)]\s+(.*)$/.exec(raw);
    if (ul || ol) {
      flushPara();
      const type = ul ? 'ul' : 'ol';
      const depth = Math.floor(((ul || ol)[1] || '').replace(/\t/g, '  ').length / 2);
      if (!list || list.type !== type || list.depth !== depth) {
        flushList();
        list = { type, depth, items: [] };
      }
      list.items.push((ul || ol)[2]);
      i += 1;
      continue;
    }
    para.push(line);
    i += 1;
  }
  flushAll();
  return out.join('\n');
}


function loadStage(stageId) {
  const stageJson = sql(`select json_build_object(
      'id', s.id, 'name', s.name, 'created_at', s.created_at,
      'data', s.data
    )::text from document_stages s where s.id = '${stageId}'`);
  if (!stageJson) return null;
  const stage = JSON.parse(stageJson);
  const scenes = JSON.parse(
    sql(`select coalesce(json_agg(data order by coalesce((data->>'order')::int, 0))::text, '[]')
         from document_scenes where stage_id = '${stageId}'`),
  );
  const recs = JSON.parse(
    sql(`select coalesce(json_agg(jsonb_build_object(
        'sessionId', r.session_id, 'kind', s.kind,
        'createdAt', r.created_at, 'data', r.data
      ) order by r.created_at, r.seq)::text, '[]')
      from runtime_records r join runtime_sessions s on s.id = r.session_id
      where s.stage_id = '${stageId}'`),
  );
  const run = JSON.parse(
    sql(`select coalesce(json_agg(json_build_object('id', id, 'state', state, 'created_at', created_at)), '[]')::text
         from generation_runs where stage_id = '${stageId}'`),
  );
  return { stage, scenes, recs, run };
}

function buildHtml({ stage, scenes, recs, run }) {
  const sorted = scenes.sort((a, b) => (a.order || 0) - (b.order || 0));

  // 讲解记录：流式快照会存多条前缀，按场景取最长的一条
  const baseSession = (id) => String(id || '').split(':generation:')[0];
  const chatByScene = new Map();
  for (const r of recs) {
    const p = r.data?.payload;
    if (p?.kind === 'chat_message' && p.role === 'assistant') {
      const sid = r.data.sceneId || p.sceneId;
      if (!sid) continue;
      if (!chatByScene.has(sid)) chatByScene.set(sid, new Map());
      const m = chatByScene.get(sid);
      const key = baseSession(r.sessionId);
      const prev = m.get(key);
      const text = p.content || '';
      if (!prev || text.length >= prev.text.length) {
        m.set(key, { ts: prev ? prev.ts : r.data.createdAt, text });
      }
    }
  }
  for (const [sid, m] of chatByScene) {
    const all = [...m.values()].sort((a, b) => (a.ts < b.ts ? -1 : 1));
    const longest = all.reduce((a, b) => (b.text.length > a.text.length ? b : a), all[0] || { text: '' });
    const allPrefix = all.length > 0 && all.every((i) => longest.text.startsWith(i.text.trim()));
    chatByScene.set(sid, allPrefix ? [{ ts: all[0].ts, text: longest.text }] : all);
  }

  // 测验作答
  const quizAnswers = new Map();
  for (const r of recs) {
    const p = r.data?.payload;
    if (p && p.phase && p.answers && Object.keys(p.answers).length) {
      const sid = r.data.sceneId;
      if (!quizAnswers.has(sid)) quizAnswers.set(sid, {});
      Object.assign(quizAnswers.get(sid), p.answers);
    }
  }

  // 项目提交与评估（PBL 运行事件里带完整正文）
  const submissions = [];
  const evaluations = [];
  for (const r of recs) {
    const p = r.data?.payload;
    if (p?.kind !== 'pbl_runtime_event') continue;
    const e = p.event || {};
    if (e.kind === 'submission_created' && p.attachment?.submission) {
      submissions.push({
        ...p.attachment.submission,
        ts: e.ts || p.attachment.submission.createdAt || r.data.createdAt,
      });
    }
    if (e.kind === 'evaluation_created' && p.attachment?.evaluation) {
      evaluations.push({
        ...p.attachment.evaluation,
        ts: e.ts || r.data.createdAt,
        microtaskId: e.microtaskId,
        milestoneId: e.milestoneId,
      });
    }
  }
  // 每个任务保留最后一次提交；同时记录提交次数
  const latestByTask = new Map();
  for (const sub of submissions) {
    const key = sub.microtaskId || sub.id;
    const cur = latestByTask.get(key);
    if (!cur) latestByTask.set(key, { ...sub, attempts: 1 });
    else {
      cur.attempts += 1;
      if (String(sub.ts) >= String(cur.ts)) latestByTask.set(key, { ...sub, attempts: cur.attempts });
    }
  }
  const finalTasks = new Set(evaluations.filter((e) => e.kind === 'final' && e.microtaskId).map((e) => e.microtaskId));
  const maxTs = submissions.reduce((a, s) => (String(s.ts) > String(a) ? String(s.ts) : a), '');
  const submissionList = [...latestByTask.values()]
    .map((s) => ({ ...s, isFinal: finalTasks.has(s.microtaskId) || String(s.ts) === maxTs }))
    .sort((a, b) => {
      if (a.isFinal !== b.isFinal) return a.isFinal ? -1 : 1;
      return String(a.ts) < String(b.ts) ? -1 : 1;
    });
  const evaluationsSorted = evaluations.sort((a, b) => (String(a.ts) < String(b.ts) ? 1 : -1));
  const finalSub = submissionList.find((s) => s.isFinal);

  // 统计
  let qTotal = 0;
  let qRight = 0;
  const quizList = [];
  for (const s of sorted.filter((x) => x.type === 'quiz')) {
    const mine = quizAnswers.get(s.id) || {};
    let answered = 0;
    let correct = 0;
    for (const q of s.content.questions || []) {
      if (!mine[q.id]) continue;
      answered += 1;
      qTotal += 1;
      if (norm(mine[q.id]) === norm((q.answer || []).join(''))) {
        correct += 1;
        qRight += 1;
      }
    }
    quizList.push({ scene: s, mine, answered, correct });
  }
  const score = qTotal ? Math.round((qRight / qTotal) * 100) : 0;

  const pblScene = sorted.find((s) => s.type === 'pbl');
  const pblProj = pblScene?.content?.projectV2 || {};
  const pblSnap = recs.find((r) => r.data?.payload?.kind === 'pbl_snapshot')?.data?.payload?.learnerState;
  const pblTasks = (pblProj.milestones || []).reduce((n, m) => n + (m.microtasks || []).length, 0);
  const pblDone = (pblSnap?.milestones || []).reduce(
    (n, m) => n + (m.microtasks || []).filter((t) => t.status === 'completed' || t.status === 'done').length,
    0,
  );
  const chatCount = recs.filter((r) => r.data?.payload?.kind === 'chat_message').length;
  const runState = run[0] || null;

  // 会话时间线
  const sessions = new Map();
  for (const r of recs) {
    const s = sessions.get(r.sessionId) || { kind: r.kind, first: r.createdAt, count: 0 };
    s.count += 1;
    if (r.createdAt < s.first) s.first = r.createdAt;
    sessions.set(r.sessionId, s);
  }
  const merged = new Map();
  for (const [id, s] of sessions) {
    const kind = id.startsWith('pbl') ? '项目工作区' : id.startsWith('quiz-attempt') ? '测验作答' : '课堂对话';
    const key = fmt(s.first).slice(0, 16) + '|' + kind;
    const cur = merged.get(key) || { time: fmt(s.first), kind, count: 0 };
    cur.count += s.count;
    merged.set(key, cur);
  }
  const timeline = [...merged.values()].sort((a, b) => (a.time < b.time ? 1 : -1));

  const sceneHref = (sid) => `/classroom/${encodeURIComponent(stage.id)}?scene=${encodeURIComponent(sid)}`;

  const sceneCards = sorted
    .map((s, i) => {
      const label = TYPE_LABEL[s.type] || s.type || '讲解';
      return `<a class="card scene" href="${sceneHref(s.id)}">
        <div class="num">${String(i + 1).padStart(2, '0')}</div>
        <div class="body">
          <div class="title">${esc(s.title)}</div>
          <div class="meta"><span class="type t-${esc(s.type || 'slide')}">${esc(label)}</span><span class="play">重听这一节 →</span></div>
        </div>
      </a>`;
    })
    .join('\n');

  const quizBlocks = quizList
    .map(({ scene, mine, answered, correct }) => {
      const qs = (scene.content.questions || [])
        .map((q, i) => {
          const ans = (q.answer || []).join('');
          const mineAns = mine[q.id] || '';
          const ok = mineAns && norm(mineAns) === norm(ans);
          return `<div class="q">
            <div class="qt">${i + 1}. ${esc(q.question)}</div>
            <ul class="opts">${(q.options || [])
              .map((o) => `<li class="${ans.includes(o.value) ? 'right' : ''}">${esc(o.value)}. ${esc(o.label)}</li>`)
              .join('')}</ul>
            <div class="row"><span class="tag">参考答案 ${esc(ans)}</span>${
              mineAns ? `<span class="tag ${ok ? 'good' : 'bad'}">你的作答 ${esc(mineAns)} ${ok ? '✓' : '✗'}</span>` : ''
            }</div>
            ${q.analysis ? `<details class="why"><summary>看解析</summary><p>${esc(q.analysis)}</p></details>` : ''}
          </div>`;
        })
        .join('');
      return `<div class="quizblock">
        <h3>${esc(scene.title)}<span class="muted">（${answered} 题作答，答对 ${correct} 题）</span></h3>
        ${qs}
        <a class="btn" href="${sceneHref(scene.id)}">重新进这一页做题 →</a>
      </div>`;
    })
    .join('');

  const transcriptBlocks = sorted
    .map((s) => {
      const chats = chatByScene.get(s.id) || [];
      const texts = chats.length
        ? chats.map((c) => `（${fmt(c.ts)}）${c.text}`)
        : (s.actions || []).filter((a) => a.type === 'speech').map((a) => a.text);
      if (!texts.length) return '';
      return `<details class="tr">
        <summary>${esc(s.title)}</summary>
        ${texts.map((t) => `<p>${esc(t)}</p>`).join('')}
      </details>`;
    })
    .filter(Boolean)
    .join('');

  const milestones = (pblProj.milestones || [])
    .map((m) => {
      const tasks = (m.microtasks || [])
        .map((t) => {
          const st = (pblSnap?.milestones || [])
            .flatMap((x) => x.microtasks || [])
            .find((x) => x.id === t.id)?.status;
          return `<li>${esc(t.title)} <span class="muted">${esc(st || t.status || 'todo')}</span></li>`;
        })
        .join('');
      return `<div class="ms"><div class="mst">${esc(m.title)}</div><ul>${tasks}</ul></div>`;
    })
    .join('');

  const mtTitle = new Map();
  const msTitle = new Map();
  for (const m of pblProj.milestones || []) {
    msTitle.set(m.id, m.title);
    for (const t of m.microtasks || []) mtTitle.set(t.id, t.title);
  }
  const submissionBlocks = submissionList.length
    ? submissionList
        .map((sub) => {
          const isFinal = sub.isFinal;
          const taskName = mtTitle.get(sub.microtaskId) || sub.microtaskId || '未命名任务';
          const msName = msTitle.get(sub.milestoneId) || '';
          const body =
            sub.kind === 'text'
              ? `<div class="md" id="md-${esc(sub.id)}">${renderMd(sub.content)}</div>`
              : `<pre class="raw">${esc(JSON.stringify(sub.content, null, 2))}</pre>`;
          return `<div class="sub ${isFinal ? 'final' : ''}">
            <div class="subhead">
              <div>
                <div class="subtitle">${esc(taskName)} ${isFinal ? '<span class="chip final">终稿</span>' : ''}</div>
                <div class="submeta">${esc(msName)}　·　提交于 ${esc(fmt(sub.ts))}${
                  sub.attempts > 1 ? `　·　该任务共提交 ${sub.attempts} 次，这里显示最后一次` : ''
                }　·　${esc(sub.kind || 'text')}　·　${String((sub.content || '').length || 0)} 字</div>
              </div>
              <button class="copy" data-target="md-${esc(sub.id)}">复制全文</button>
            </div>
            <details ${isFinal ? 'open' : ''}><summary>${isFinal ? '展开/收起终稿正文' : '展开正文'}</summary>${body}</details>
          </div>`;
        })
        .join('')
    : '<p class="muted">还没有提交记录。</p>';

  const evalBlocks = evaluationsSorted
    .filter((e) => e.feedback || e.whatsNext || (e.whatYouLearned || []).length)
    .map((e) => {
      const stars = '★'.repeat(Number(e.stars) || 0) + '☆'.repeat(Math.max(0, 5 - (Number(e.stars) || 0)));
      const list = (arr) =>
        (arr || []).length ? `<ul>${arr.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
      return `<div class="eval">
        <div class="subhead">
          <div class="subtitle">${esc(mtTitle.get(e.microtaskId) || (e.kind === 'final' ? '项目终稿评估' : '任务评估'))} ${
            e.kind === 'final' ? '<span class="chip final">终稿评估</span>' : ''
          }</div>
          <div class="stars">${Number(e.stars) > 0 ? stars : ""}</div>
        </div>
        <div class="submeta">${esc(fmt(e.ts))}</div>
        ${e.feedback ? `<p>${esc(e.feedback)}</p>` : ''}
        ${(e.whatYouBuilt || []).length ? `<div class="evsec"><b>你做出了</b>${list(e.whatYouBuilt)}</div>` : ''}
        ${(e.whatYouLearned || []).length ? `<div class="evsec"><b>你学到了</b>${list(e.whatYouLearned)}</div>` : ''}
        ${e.whatsNext ? `<div class="evsec"><b>下一步</b><p>${esc(e.whatsNext)}</p></div>` : ''}
      </div>`;
    })
    .join('');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(stage.name)} · 学习记录</title>
<style>
  :root { color-scheme: light dark; --bg:#f7f7fb; --fg:#1b1b22; --muted:#6b6b7b; --card:#fff; --line:#e6e6ef; --accent:#6d28d9; --good:#0f9d58; --bad:#d93025; }
  @media (prefers-color-scheme: dark) { :root { --bg:#0f0f14; --fg:#ecedf3; --muted:#9a9aad; --card:#17171f; --line:#2a2a36; --accent:#a78bfa; } }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--fg); font:15px/1.7 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif; }
  .wrap { max-width: 980px; margin: 0 auto; padding: 32px 20px 64px; }
  header.top { display:flex; align-items:center; justify-content:space-between; gap:16px; margin-bottom: 20px; }
  .brand { font-size:13px; color:var(--muted); letter-spacing:.08em; text-transform:uppercase; }
  h1 { font-size: 28px; margin: 4px 0 2px; }
  .sub { color: var(--muted); font-size: 13px; }
  .summary { display:grid; grid-template-columns: 1.15fr 1fr 1fr 1fr; gap:12px; margin: 22px 0 8px; }
  .stat { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:14px 16px; }
  .stat .k { font-size:12px; color:var(--muted); }
  .stat .v { font-size:22px; font-weight:700; margin-top:2px; }
  .badge { background: linear-gradient(135deg,#7c3aed,#c026d3); color:#fff; border:none; }
  .badge .k { color: rgba(255,255,255,.8); }
  h2 { font-size:19px; margin: 34px 0 12px; padding-bottom:8px; border-bottom:1px solid var(--line); }
  .grid { display:grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap:10px; }
  .card { display:flex; gap:12px; background:var(--card); border:1px solid var(--line); border-radius:14px; padding:14px; text-decoration:none; color:inherit; transition:.15s; }
  .card:hover { border-color: var(--accent); transform: translateY(-1px); }
  .card .num { font-variant-numeric: tabular-nums; color:var(--muted); font-weight:700; }
  .card .title { font-weight:600; }
  .meta { display:flex; align-items:center; gap:10px; margin-top:6px; font-size:12px; }
  .type { padding:1px 8px; border-radius:999px; border:1px solid var(--line); color:var(--muted); }
  .t-quiz { color:#b45309; border-color:#f3c98b; }
  .t-pbl { color:#0e7490; border-color:#93dbe9; }
  .t-interactive { color:#6d28d9; border-color:#c9b6f7; }
  .play { color: var(--accent); }
  .quizblock { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:16px 18px; margin-bottom:14px; }
  .quizblock h3 { margin:0 0 12px; font-size:16px; }
  .muted { color: var(--muted); font-weight:400; font-size:13px; }
  .q { padding: 10px 0; border-top:1px dashed var(--line); }
  .q:first-of-type { border-top:none; }
  .qt { font-weight:600; margin-bottom:6px; }
  .opts { margin:6px 0 8px; padding-left: 18px; }
  .opts li.right { color: var(--good); font-weight:600; }
  .row { display:flex; gap:8px; flex-wrap:wrap; }
  .tag { font-size:12px; border:1px solid var(--line); border-radius:999px; padding:2px 10px; color:var(--muted); }
  .tag.good { color:var(--good); border-color:#a7d8bb; }
  .tag.bad { color:var(--bad); border-color:#f0b3ad; }
  .why { margin-top:8px; font-size:13px; color:var(--muted); }
  .why summary { cursor:pointer; }
  .btn { display:inline-block; margin-top:10px; font-size:13px; color:#fff; background:var(--accent); padding:6px 12px; border-radius:10px; text-decoration:none; }
  .tr { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:12px 14px; margin-bottom:8px; }
  .tr summary { cursor:pointer; font-weight:600; }
  .tr p { margin:10px 0 0; color:var(--fg); }
  .ms { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:12px 16px; margin-bottom:8px; }
  .mst { font-weight:600; }
  .ms ul { margin:6px 0 0; padding-left:18px; }
  .sub, .eval { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:14px 16px; margin-bottom:12px; }
  .sub.final { border-color:#a78bfa; box-shadow:0 0 0 3px rgba(124,58,237,.06); }
  .subhead { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; }
  .subtitle { font-weight:600; }
  .submeta { color:var(--muted); font-size:12px; margin-top:2px; }
  .chip { font-size:11px; border-radius:999px; padding:1px 8px; margin-left:6px; vertical-align:middle; }
  .chip.final { background:#7c3aed; color:#fff; }
  .copy { font-size:12px; border:1px solid var(--line); background:transparent; color:var(--muted); border-radius:8px; padding:4px 10px; cursor:pointer; }
  .copy:hover { color:var(--accent); border-color:var(--accent); }
  .sub details { margin-top:10px; }
  .sub summary { cursor:pointer; font-size:13px; color:var(--accent); }
  .md { margin-top:10px; border-top:1px dashed var(--line); padding-top:10px; font-size:14px; }
  .md h3 { font-size:16px; margin:18px 0 8px; }
  .md h4 { font-size:14px; margin:14px 0 6px; }
  .md h5 { font-size:13px; margin:12px 0 6px; color:var(--muted); }
  .md p { margin:8px 0; }
  .md ul, .md ol { margin:8px 0; padding-left:20px; }
  .md li { margin:3px 0; }
  .md hr { border:none; border-top:1px solid var(--line); margin:16px 0; }
  .md blockquote { margin:8px 0; padding:6px 12px; border-left:3px solid var(--accent); color:var(--muted); background:rgba(127,127,127,.05); }
  .md code { font-size:12px; background:rgba(127,127,127,.14); border-radius:4px; padding:1px 5px; }
  .mdtable { overflow-x:auto; margin:10px 0; }
  .mdtable table { font-size:12.5px; }
  .raw { white-space:pre-wrap; word-break:break-word; font-size:12px; background:rgba(127,127,127,.06); padding:10px; border-radius:10px; }
  .stars { color:#f59e0b; letter-spacing:2px; }
  .eval p { margin:8px 0; }
  .evsec { margin-top:10px; font-size:13.5px; }
  .evsec b { display:block; margin-bottom:4px; }
  .evsec ul { margin:4px 0; padding-left:20px; }
  table { width:100%; border-collapse: collapse; background:var(--card); border:1px solid var(--line); border-radius:12px; overflow:hidden; font-size:13px; }
  th, td { text-align:left; padding:8px 12px; border-bottom:1px solid var(--line); }
  th { background: rgba(127,127,127,.08); font-weight:600; }
  tr:last-child td { border-bottom:none; }
  footer { margin-top:36px; color:var(--muted); font-size:12px; }
  .actions { display:flex; gap:10px; flex-wrap:wrap; margin-top:14px; }
  .actions a { font-size:13px; }
</style>
</head>
<body>
<div class="wrap">
  <header class="top">
    <div>
      <div class="brand">OpenMAIC · 学习记录</div>
      <h1>${esc(stage.name)}</h1>
      <div class="sub">导出于 ${esc(fmt(new Date().toISOString()))}　·　课程 ID ${esc(stage.id)}　·　${
        runState ? `生成于 ${esc(fmt(runState.created_at))}（${esc(runState.state)}）` : '无生成记录'
      }</div>
    </div>
  </header>

  <div class="summary">
    <div class="stat badge"><div class="k">测验得分</div><div class="v">${score} 分</div><div class="k">${qRight}/${qTotal} 题答对</div></div>
    <div class="stat"><div class="k">课程场景</div><div class="v">${sorted.length}</div><div class="k">讲解 ${sorted.filter((s) => s.type === 'slide').length} · 测验 ${
      sorted.filter((s) => s.type === 'quiz').length
    } · 项目 ${sorted.filter((s) => s.type === 'pbl').length}</div></div>
    <div class="stat"><div class="k">课堂讲解</div><div class="v">${chatCount}</div><div class="k">条 AI 讲授消息</div></div>
    <div class="stat"><div class="k">项目任务</div><div class="v">${pblDone}/${pblTasks || 0}</div><div class="k">已完成任务 · 提交 ${submissions.length} 次 · 评估 ${evaluations.length} 次</div></div>
  </div>

  <div class="actions">
    <a class="btn" href="/classroom/${encodeURIComponent(stage.id)}">从第一节重听整门课 →</a>
    ${finalSub ? `<a class="btn" href="#submissions">查看项目实战终稿 →</a><a class="btn" style="background:transparent;color:var(--accent);border:1px solid var(--accent)" href="#evaluations">查看 AI 评估 →</a>` : ''}
    <a class="btn" style="background:transparent;color:var(--accent);border:1px solid var(--accent)" href="/">回到课程库</a>
  </div>

  <h2>逐节重听</h2>
  <div class="grid">
    ${sceneCards}
  </div>

  <h2>测验与作答</h2>
  ${quizBlocks || '<p class="muted">这门课没有测验。</p>'}

  ${
    pblScene
      ? `<h2>项目实战：${esc(pblProj.title || pblScene.title)}</h2>
         <p class="muted">${esc(stripHtml(pblProj.description || ''))}</p>
         <p><a class="btn" href="${sceneHref(pblScene.id)}">进入项目工作区继续做 →</a></p>
         <h2 id="submissions">提交记录与终稿（${submissionList.length} 条）</h2>
         ${finalSub ? `<p class="muted">终稿标题：${esc(((finalSub.content || '').split('\n').find((l) => l.trim()) || '（无标题）').replace(/^#{1,6}\s*/, ''))}　·　${esc(fmt(finalSub.ts))}</p>` : ''}
         ${submissionBlocks}
         ${evalBlocks ? `<h2 id="evaluations">AI 评估与反馈</h2>${evalBlocks}` : ''}
         <h2>里程碑与任务状态</h2>
         ${milestones}`
      : ''
  }

  <h2>课堂讲解全文</h2>
  ${transcriptBlocks || '<p class="muted">没有留存讲解文本。</p>'}

  <h2>课堂时间线</h2>
  <table>
    <thead><tr><th>时间</th><th>类型</th><th>记录条数</th></tr></thead>
    <tbody>${timeline.map((t) => `<tr><td>${esc(t.time)}</td><td>${esc(t.kind)}</td><td>${t.count}</td></tr>`).join('')}</tbody>
  </table>

  <footer>本页由 scripts/export-records.cjs 从本地 PostgreSQL 导出，随学习进度变化可重新生成。</footer>
</div>
<script>
document.addEventListener('click', function (e) {
  var btn = e.target.closest('.copy');
  if (!btn) return;
  var el = document.getElementById(btn.dataset.target);
  if (!el) return;
  var text = el.innerText;
  var done = function () { var old = btn.textContent; btn.textContent = '已复制'; setTimeout(function () { btn.textContent = old; }, 1200); };
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(done, function () { fallback(); });
  } else { fallback(); }
  function fallback() {
    var ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); done(); } catch (err) {}
    document.body.removeChild(ta);
  }
});
</script>
</body>
</html>`;
}

function main() {
  const explicit = process.argv.slice(2);
  let ids = explicit.slice();
  if (!ids.length) {
    const rows = sql(`select id from document_stages order by created_at`);
    ids = rows ? rows.split('\n').map((s) => s.trim()).filter(Boolean) : [];
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const id of ids) {
    const data = loadStage(id);
    if (!data) {
      console.warn('skip (not found): ' + id);
      continue;
    }
    const html = buildHtml(data);
    const file = path.join(OUT_DIR, `${id}.html`);
    fs.writeFileSync(file, html, 'utf8');
    console.log(`wrote ${path.relative(ROOT, file)} (${(html.length / 1024).toFixed(1)} KB) — ${data.stage.name}`);
  }
  // 索引页：只在批量导出时刷新；单课按需导出（页面路由）不必每次重写
  if (explicit.length) return;
  const rows = sql(`select json_agg(json_build_object('id', id, 'name', name, 'at', created_at) order by updated_at desc)::text from document_stages`);
  const list = rows ? JSON.parse(rows) : [];
  const index = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>学习记录 · OpenMAIC</title>
<style>
  :root{color-scheme:light dark;--bg:#f7f7fb;--fg:#1b1b22;--muted:#6b6b7b;--card:#fff;--line:#e6e6ef;--accent:#6d28d9}
  @media (prefers-color-scheme: dark){:root{--bg:#0f0f14;--fg:#ecedf3;--muted:#9a9aad;--card:#17171f;--line:#2a2a36;--accent:#a78bfa}}
  body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.7 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif}
  .wrap{max-width:820px;margin:0 auto;padding:40px 20px}
  h1{font-size:26px;margin:0 0 4px}
  .sub{color:var(--muted);font-size:13px;margin-bottom:24px}
  a.card{display:block;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 16px;margin-bottom:10px;text-decoration:none;color:inherit}
  a.card:hover{border-color:var(--accent)}
  .t{font-weight:600}
  .m{color:var(--muted);font-size:12px;margin-top:4px}
</style></head><body><div class="wrap">
<h1>学习记录</h1><div class="sub">点一门课，看它的总结、测验作答与逐节重听入口。</div>
${list
  .map(
    (s) => `<a class="card" href="/records/${encodeURIComponent(s.id)}.html"><div class="t">${esc(s.name)}</div><div class="m">${esc(
      fmt(s.at),
    )}　·　${esc(s.id)}</div></a>`,
  )
  .join('')}
</div></body></html>`;
  fs.writeFileSync(path.join(OUT_DIR, 'index.html'), index, 'utf8');
  console.log('wrote public/records/index.html');
}

main();
