import express, { type Request, type Response } from 'express';
import multer from 'multer';
import {
  MAX_UPLOAD_BYTES,
  askQuestion,
  claimAiQuestion,
  deleteConversation,
  getCurrentPresenceSnapshot,
  getStoredFileMeta,
  isSafeInlineImageMime,
  isTextPreviewable,
  passAiQuestion,
  setClientMode,
  storeUploadedFile,
  submitAiReply,
  syncClientState,
  updateAiStatus,
  updateClientNickname,
  verifyAiPassword,
} from './engine.js';
import { isRedisConfigured, isVercelRuntime, readFileBinary } from './storage.js';
import type { UserRole } from '../types.js';

export function createApiApp() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_UPLOAD_BYTES,
      files: 1,
    },
  });

  app.get('/api/health', async (_req: Request, res: Response) => {
    const presence = await getCurrentPresenceSnapshot();
    res.json({
      ok: true,
      onlineAiCount: presence.onlineAiCount,
      runtime: isVercelRuntime() ? 'vercel' : 'node',
      persistentStore: isRedisConfigured() ? 'redis' : isVercelRuntime() ? 'tmp' : 'disk',
    });
  });

  // Verify AI Mode code/password strictly on the server
  app.post('/api/ai/verify', async (req: Request, res: Response) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId.trim() : '';
    const result = await verifyAiPassword(password, clientId);
    if (!result.ok) {
      res.status(result.status).json({ ok: false, message: result.message });
      return;
    }
    res.json({ ok: true, aiToken: result.aiToken });
  });

  // HTTP REST sync endpoint (powers Vercel serverless deployment and WS fallback)
  app.post('/api/sync', async (req: Request, res: Response) => {
    const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId.trim().slice(0, 100) : '';
    const nickname = typeof req.body?.nickname === 'string' ? req.body.nickname : '';
    const preferredRole: UserRole = req.body?.preferredRole === 'ai' ? 'ai' : 'user';
    const aiToken = typeof req.body?.aiToken === 'string' ? req.body.aiToken : null;

    if (!clientId) {
      res.status(400).json({ ok: false, message: '식별자가 필요합니다.' });
      return;
    }

    const state = await syncClientState({
      clientId,
      nickname,
      preferredRole,
      aiToken,
      touchHttpPresence: true,
    });
    res.json(state);
  });

  app.post('/api/nickname', async (req: Request, res: Response) => {
    const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId.trim().slice(0, 100) : '';
    const nickname = typeof req.body?.nickname === 'string' ? req.body.nickname : '';
    if (!clientId) {
      res.status(400).json({ ok: false, message: '식별자가 필요합니다.' });
      return;
    }
    await updateClientNickname(clientId, nickname);
    res.json({ ok: true });
  });

  app.post('/api/mode', async (req: Request, res: Response) => {
    const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId.trim().slice(0, 100) : '';
    const nickname = typeof req.body?.nickname === 'string' ? req.body.nickname : '';
    const role: UserRole = req.body?.role === 'ai' ? 'ai' : 'user';
    const aiToken = typeof req.body?.aiToken === 'string' ? req.body.aiToken : null;
    const keepAiAssigned = req.body?.keepAiAssigned === true;

    if (!clientId) {
      res.status(400).json({ ok: false, message: '식별자가 필요합니다.' });
      return;
    }
    const result = await setClientMode({
      clientId,
      nickname,
      role,
      aiToken,
      touchHttpPresence: true,
      keepAiAssigned,
    });
    if (!result.ok) {
      res.status(403).json({ ok: false, revoked: true, message: '권한 인증이 필요합니다.' });
      return;
    }
    res.json(result);
  });

  app.post('/api/ask', async (req: Request, res: Response) => {
    const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId.trim().slice(0, 100) : '';
    const nickname = typeof req.body?.nickname === 'string' ? req.body.nickname : '';
    const conversationId =
      typeof req.body?.conversationId === 'string' ? req.body.conversationId : null;
    const messageId = typeof req.body?.messageId === 'string' ? req.body.messageId : '';
    const text = typeof req.body?.text === 'string' ? req.body.text : '';
    const attachments = req.body?.attachments;

    if (!clientId) {
      res.status(400).json({ ok: false, message: '식별자가 필요합니다.' });
      return;
    }
    const conversation = await askQuestion({
      clientId,
      nickname,
      conversationId,
      messageId,
      text,
      attachments,
    });
    if (!conversation) {
      res.status(400).json({ ok: false, message: '질문 내용을 입력해 주세요.' });
      return;
    }
    res.json({ ok: true, conversation });
  });

  app.delete('/api/conversations/:id', async (req: Request, res: Response) => {
    const conversationId = String(req.params.id || '');
    const clientId =
      typeof req.query.clientId === 'string'
        ? req.query.clientId.trim().slice(0, 100)
        : typeof req.body?.clientId === 'string'
          ? req.body.clientId.trim().slice(0, 100)
          : '';
    if (!clientId) {
      res.status(400).json({ ok: false, message: '식별자가 필요합니다.' });
      return;
    }
    await deleteConversation(clientId, conversationId);
    res.json({ ok: true });
  });

  app.post('/api/ai/status', async (req: Request, res: Response) => {
    const result = await updateAiStatus({
      clientId: typeof req.body?.clientId === 'string' ? req.body.clientId.trim().slice(0, 100) : '',
      aiToken: typeof req.body?.aiToken === 'string' ? req.body.aiToken : null,
      conversationId: typeof req.body?.conversationId === 'string' ? req.body.conversationId : '',
      statusText: typeof req.body?.statusText === 'string' ? req.body.statusText : '',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  app.post('/api/ai/reply', async (req: Request, res: Response) => {
    const result = await submitAiReply({
      clientId: typeof req.body?.clientId === 'string' ? req.body.clientId.trim().slice(0, 100) : '',
      aiToken: typeof req.body?.aiToken === 'string' ? req.body.aiToken : null,
      conversationId: typeof req.body?.conversationId === 'string' ? req.body.conversationId : '',
      messageId: typeof req.body?.messageId === 'string' ? req.body.messageId : '',
      text: typeof req.body?.text === 'string' ? req.body.text : '',
      attachments: req.body?.attachments,
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  app.post('/api/ai/pass', async (req: Request, res: Response) => {
    const result = await passAiQuestion({
      clientId: typeof req.body?.clientId === 'string' ? req.body.clientId.trim().slice(0, 100) : '',
      aiToken: typeof req.body?.aiToken === 'string' ? req.body.aiToken : null,
      conversationId: typeof req.body?.conversationId === 'string' ? req.body.conversationId : '',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  app.post('/api/ai/claim', async (req: Request, res: Response) => {
    const result = await claimAiQuestion({
      clientId: typeof req.body?.clientId === 'string' ? req.body.clientId.trim().slice(0, 100) : '',
      aiToken: typeof req.body?.aiToken === 'string' ? req.body.aiToken : null,
      conversationId: typeof req.body?.conversationId === 'string' ? req.body.conversationId : '',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  app.post('/api/upload', (req: Request, res: Response) => {
    upload.single('file')(req, res, async (err: unknown) => {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({ ok: false, message: '파일 크기는 최대 5MB까지 가능합니다.' });
          return;
        }
        res.status(400).json({ ok: false, message: '파일 업로드 중 오류가 발생했습니다.' });
        return;
      }
      if (err) {
        res.status(500).json({ ok: false, message: '파일을 저장하지 못했습니다.' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ ok: false, message: '업로드할 파일이 없습니다.' });
        return;
      }

      try {
        const attachment = await storeUploadedFile({
          originalName: req.file.originalname || 'file',
          mimeType: req.file.mimetype || 'application/octet-stream',
          size: req.file.size,
          buffer: req.file.buffer,
          rawKind: typeof req.body?.kind === 'string' ? req.body.kind : undefined,
        });
        res.json({ ok: true, attachment });
      } catch {
        res.status(500).json({ ok: false, message: '파일을 저장하지 못했습니다.' });
      }
    });
  });

  app.get('/api/files/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    const meta = await getStoredFileMeta(id);
    if (!meta) {
      res.status(404).send('파일을 찾을 수 없습니다.');
      return;
    }
    const buffer = await readFileBinary(meta);
    if (!buffer) {
      res.status(404).send('파일이 삭제되었거나 존재하지 않습니다.');
      return;
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    const forceDownload = req.query.download === '1' || !isSafeInlineImageMime(meta.mimeType);
    const encodedName = encodeURIComponent(meta.filename).replace(/'/g, '%27');

    if (forceDownload) {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodedName}`);
    } else {
      res.setHeader('Content-Type', meta.mimeType);
      res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodedName}`);
    }
    res.send(buffer);
  });

  app.get('/api/files/:id/text', async (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    const meta = await getStoredFileMeta(id);
    if (!meta) {
      res.status(404).json({ ok: false, message: '파일을 찾을 수 없습니다.' });
      return;
    }
    if (!isTextPreviewable(meta.filename, meta.mimeType)) {
      res.status(400).json({ ok: false, message: '미리보기를 지원하지 않는 파일 형식입니다.' });
      return;
    }
    const buffer = await readFileBinary(meta);
    if (!buffer) {
      res.status(404).json({ ok: false, message: '파일이 존재하지 않습니다.' });
      return;
    }
    const maxPreview = 100 * 1024;
    const truncated = buffer.length > maxPreview;
    const content = buffer.subarray(0, maxPreview).toString('utf-8');
    res.json({ ok: true, filename: meta.filename, content, truncated });
  });

  return app;
}
