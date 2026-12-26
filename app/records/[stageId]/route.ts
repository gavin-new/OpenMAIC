import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * `/records/<stageId>` — 学习记录页（课程总结、测验作答、逐节重听）。
 *
 * 页面内容由 `scripts/export-records.cjs` 从 PostgreSQL 现算：这里先跑一次脚本，
 * 再把生成好的 HTML 返回。这样任何一门课（包括刚生成的新课）都能直接打开，
 * 不需要重新 build，也不需要把记录页手工导出来放进 public。
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const STAGE_ID = /^stage-[A-Za-z0-9_-]{1,64}$/;

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ stageId: string }> },
) {
  const { stageId } = await params;
  if (!STAGE_ID.test(stageId)) {
    return new Response('无效的课程 ID', { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }

  const root = process.cwd();
  const script = path.join(root, 'scripts', 'export-records.cjs');
  const file = path.join(root, 'public', 'records', `${stageId}.html`);

  try {
    execFileSync(process.execPath, [script, stageId], {
      cwd: root,
      timeout: 60_000,
      stdio: 'pipe',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return new Response(`生成学习记录失败：${message}`, {
      status: 500,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }

  try {
    const html = readFileSync(file, 'utf8');
    return new Response(html, {
      status: 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
      },
    });
  } catch {
    return new Response('这门课还没有可导出的记录。', {
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }
}
