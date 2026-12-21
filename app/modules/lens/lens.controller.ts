import { Body, Controller, Get, Post, Query, Res } from '@nestjs/common';
import { BaseController } from '@fsiaonma/elpis/nest';
import type { Response } from 'express';
import { LensError, LensService, StartBody } from './lens.service';

/**
 * Experience Studio 的接口。
 * 路径都是固定的、参数走 query 或 body：Elpis 的签名白名单按完整路径匹配。
 */
@Controller('api/lens')
export class LensController extends BaseController {
  constructor(private readonly service: LensService) {
    super();
  }

  private async wrap<T>(run: () => T | Promise<T>) {
    try {
      return this.success(await run());
    } catch (error) {
      if (error instanceof LensError) return this.fail(error.message, error.status);
      throw error;
    }
  }

  @Get('config')
  config() {
    return this.success(this.service.publicConfig());
  }

  @Get('sessions')
  sessions() {
    return this.success(this.service.listSessions());
  }

  @Get('session')
  session(@Query('id') id: string) {
    return this.wrap(() => this.service.getSession(String(id || '')));
  }

  @Post('session/start')
  start(@Body() body: StartBody) {
    return this.wrap(() => this.service.start(body));
  }

  @Post('session/continue')
  continueSession(@Body() body: { id?: string; focus?: string; extraSteps?: number }) {
    return this.wrap(() => this.service.continueSession(body || {}));
  }

  @Post('session/regress')
  regress(@Body() body: { productKey?: string; sessionId?: string; url?: string }) {
    return this.wrap(() => this.service.regress(body || {}));
  }

  /** 人工接管：使用者在实时画面里亲自操作页面（登录、验证码） */
  @Post('session/takeover')
  takeover(@Body() body: { id?: string }) {
    return this.wrap(() => this.service.takeover(String(body?.id || '')));
  }

  @Post('session/resume')
  resume(@Body() body: { id?: string }) {
    return this.wrap(() => this.service.resume(String(body?.id || '')));
  }

  @Post('session/input')
  input(@Body() body: { id?: string; inputs?: unknown }) {
    return this.wrap(() => this.service.humanInput(String(body?.id || ''), body?.inputs));
  }

  @Post('session/stop')
  stop(@Body() body: { id?: string; force?: boolean }) {
    return this.wrap(() => this.service.stop(String(body?.id || ''), body?.force === true));
  }

  @Post('session/delete')
  remove(@Body() body: { id?: string }) {
    return this.wrap(() => {
      this.service.remove(String(body?.id || ''));
      return { ok: true };
    });
  }

  @Get('session/events')
  events(@Query('id') id: string) {
    return this.wrap(() => this.service.events(String(id || '')));
  }

  /** 截图文件。只接受会话目录里的 jpg 文件名。 */
  @Get('session/shot')
  shot(@Query('id') id: string, @Query('file') file: string, @Res() res: Response) {
    const target = this.service.shotPath(String(id || ''), String(file || ''));
    if (!target) {
      res.status(404).end();
      return;
    }
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.type('image/jpeg').sendFile(target);
  }

  /** 最近一帧实时画面（页面刚打开、还没收到推送时用） */
  @Get('session/frame')
  frame(@Query('id') id: string, @Res() res: Response) {
    const frame = this.service.lastFrame(String(id || ''));
    if (!frame) {
      res.status(204).end();
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.type('image/jpeg').send(Buffer.from(frame.image, 'base64'));
  }

  @Get('session/trace')
  trace(@Query('id') id: string, @Query('runId') runId: string) {
    return this.wrap(async () => {
      if (!/^[a-f0-9-]{8,64}$/i.test(String(runId || ''))) throw new LensError('invalid runId');
      const trace = await this.service.loadTrace(String(id || ''), runId);
      if (!trace) throw new LensError('trace not found', 404);
      return trace;
    });
  }

  /**
   * 实时推送（SSE）。事件：
   *   sync      会话数据（有变化时推送，已做节流）
   *   activity  Agent 的决策、操作、观察
   *   frame     浏览器实时画面（JPEG，base64）
   *   done      主流程结束
   */
  @Get('session/stream')
  stream(@Query('id') rawId: string, @Res() res: Response) {
    const id = String(rawId || '');
    let session;
    try {
      session = this.service.getSession(id);
    } catch {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    (res as unknown as { flushHeaders?: () => void }).flushHeaders?.();

    const emit = (event: string, data: unknown) => {
      if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    emit('sync', session);
    const frame = this.service.lastFrame(id);
    if (frame) emit('frame', { image: frame.image, w: frame.w, h: frame.h, source: frame.source });

    const unsubscribe = this.service.subscribe(id, (event) => emit(event.type, event.data));
    if (!unsubscribe) {
      // 会话不在内存里：已经结束，没有后续事件
      emit('done', { status: session.status });
      res.end();
      return;
    }
    const heartbeat = setInterval(() => {
      if (!res.writableEnded) res.write(': ping\n\n');
    }, 15000);
    res.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  }

  @Post('finding/ask')
  ask(@Body() body: { id?: string; findingId?: string; question?: string }) {
    return this.wrap(() => this.service.ask(body || {}));
  }

  @Post('finding/verify')
  verify(@Body() body: { id?: string; findingId?: string }) {
    return this.wrap(() => this.service.verifyFinding(body || {}));
  }

  @Post('finding/feedback')
  findingFeedback(@Body() body: { id?: string; findingId?: string; verdict?: string; note?: string }) {
    return this.wrap(() => this.service.findingFeedback(body || {}));
  }

  @Post('suggestion/feedback')
  suggestionFeedback(@Body() body: { id?: string; suggestionId?: string; verdict?: string; note?: string }) {
    return this.wrap(() => this.service.suggestionFeedback(body || {}));
  }

  @Get('memory/list')
  memoryList() {
    return this.success(this.service.listMemory());
  }

  @Get('memory')
  memory(@Query('key') key: string) {
    return this.wrap(() => this.service.getMemory(String(key || '')));
  }

  @Post('memory/delete')
  memoryDelete(@Body() body: { key?: string }) {
    return this.wrap(() => {
      this.service.removeMemory(String(body?.key || ''));
      return { ok: true };
    });
  }

  @Post('memory/learning')
  memoryLearning(@Body() body: { key?: string; at?: number }) {
    return this.wrap(() => this.service.removeLearning(String(body?.key || ''), Number(body?.at)));
  }
}
