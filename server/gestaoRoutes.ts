import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PublicUser } from './db.ts';
import { GestaoDb, GestaoOperationError } from './gestaoDb.ts';
import { canAccessGestao } from '../src/types/auth.ts';

function safeDecodeId(rawId: string): string {
  try {
    const decoded = decodeURIComponent(rawId).trim();
    if (!decoded) {
      throw new GestaoOperationError(400, 'Identificador inválido.');
    }
    return decoded;
  } catch (err) {
    if (err instanceof GestaoOperationError) throw err;
    throw new GestaoOperationError(400, 'Identificador inválido.');
  }
}

async function readObjectBody(
  req: IncomingMessage,
  readJsonBody: (req: IncomingMessage, maxBytes?: number) => Promise<any>
): Promise<Record<string, any>> {
  let body: unknown;
  try {
    body = await readJsonBody(req);
  } catch (err: any) {
    throw new GestaoOperationError(400, err?.message || 'JSON inválido no corpo da requisição.');
  }
  if (body === undefined || body === null) {
    return {};
  }
  if (typeof body !== 'object' || Array.isArray(body)) {
    throw new GestaoOperationError(400, 'Corpo da requisição deve ser um objeto JSON.');
  }
  return body as Record<string, any>;
}

export async function handleGestaoRoutes(params: {
  req: IncomingMessage;
  res: ServerResponse;
  urlObj: URL;
  pathname: string;
  method: string;
  currentUser: PublicUser;
  gestaoDb: GestaoDb;
  readJsonBody: (req: IncomingMessage, maxBytes?: number) => Promise<any>;
  sendJson: (res: ServerResponse, status: number, data: unknown) => void;
}): Promise<boolean> {
  const { req, res, urlObj, pathname, method, currentUser, gestaoDb, readJsonBody, sendJson } =
    params;

  if (pathname !== '/api/gestao' && !pathname.startsWith('/api/gestao/')) {
    return false;
  }

  if (!canAccessGestao(currentUser.role)) {
    sendJson(res, 403, { erro: 'Acesso restrito à equipe de gestão.' });
    return true;
  }

  try {
    // 1. Overview
    if (pathname === '/api/gestao/overview' && method === 'GET') {
      const month = urlObj.searchParams.get('month') || undefined;
      const date = urlObj.searchParams.get('date') || undefined;
      const userId = urlObj.searchParams.get('userId') || undefined;
      const overview = gestaoDb.getOverview(currentUser, { month, date, userId });
      sendJson(res, 200, overview);
      return true;
    }

    // 2. Demands
    if (pathname === '/api/gestao/demands' && method === 'GET') {
      const userId = urlObj.searchParams.get('userId') || undefined;
      const demands = gestaoDb.listDemands(currentUser, { userId });
      sendJson(res, 200, { demands });
      return true;
    }

    if (pathname === '/api/gestao/demands' && method === 'POST') {
      const body = await readObjectBody(req, readJsonBody);
      const demand = gestaoDb.createDemand(currentUser, body as any);
      sendJson(res, 201, { demand });
      return true;
    }

    const kanbanMatch = pathname.match(/^\/api\/gestao\/demands\/([^/]+)\/kanban$/);
    if (kanbanMatch && (method === 'PUT' || method === 'PATCH')) {
      const demandId = safeDecodeId(kanbanMatch[1]);
      const body = await readObjectBody(req, readJsonBody);
      const demand = gestaoDb.updateDemandKanban(demandId, currentUser, body as any);
      sendJson(res, 200, { demand });
      return true;
    }

    const demandMatch = pathname.match(/^\/api\/gestao\/demands\/([^/]+)$/);
    if (demandMatch) {
      const demandId = safeDecodeId(demandMatch[1]);
      if (method === 'PUT' || method === 'PATCH') {
        const body = await readObjectBody(req, readJsonBody);
        const demand = gestaoDb.updateDemand(demandId, currentUser, body as any);
        sendJson(res, 200, { demand });
        return true;
      }
      if (method === 'DELETE') {
        gestaoDb.deleteDemand(demandId, currentUser);
        sendJson(res, 200, { ok: true });
        return true;
      }
    }

    // 2b. Kanban Boards & Columns
    if (pathname === '/api/gestao/kanban/boards' && method === 'GET') {
      const boards = gestaoDb.listKanbanBoards(currentUser);
      sendJson(res, 200, { boards });
      return true;
    }

    if (pathname === '/api/gestao/kanban/boards' && method === 'POST') {
      const body = await readObjectBody(req, readJsonBody);
      const board = gestaoDb.createKanbanBoard(currentUser, body as any);
      sendJson(res, 201, { board });
      return true;
    }

    const kanbanColumnsReorderMatch = pathname.match(
      /^\/api\/gestao\/kanban\/boards\/([^/]+)\/columns\/reorder$/
    );
    if (kanbanColumnsReorderMatch && (method === 'PUT' || method === 'PATCH')) {
      const boardId = safeDecodeId(kanbanColumnsReorderMatch[1]);
      const body = await readObjectBody(req, readJsonBody);
      const result = gestaoDb.reorderKanbanColumns(boardId, currentUser, body as any);
      sendJson(res, 200, result);
      return true;
    }

    const kanbanColumnsMatch = pathname.match(
      /^\/api\/gestao\/kanban\/boards\/([^/]+)\/columns$/
    );
    if (kanbanColumnsMatch && method === 'POST') {
      const boardId = safeDecodeId(kanbanColumnsMatch[1]);
      const body = await readObjectBody(req, readJsonBody);
      const result = gestaoDb.createKanbanColumn(boardId, currentUser, body as any);
      sendJson(res, 201, result);
      return true;
    }

    const kanbanColumnItemMatch = pathname.match(
      /^\/api\/gestao\/kanban\/boards\/([^/]+)\/columns\/([^/]+)$/
    );
    if (kanbanColumnItemMatch) {
      const boardId = safeDecodeId(kanbanColumnItemMatch[1]);
      const columnId = safeDecodeId(kanbanColumnItemMatch[2]);
      if (method === 'PUT' || method === 'PATCH') {
        const body = await readObjectBody(req, readJsonBody);
        const result = gestaoDb.updateKanbanColumn(boardId, columnId, currentUser, body as any);
        sendJson(res, 200, result);
        return true;
      }
      if (method === 'DELETE') {
        const body = await readObjectBody(req, readJsonBody);
        const targetColumnId =
          urlObj.searchParams.get('targetColumnId') ?? body.targetColumnId;
        const result = gestaoDb.deleteKanbanColumn(boardId, columnId, currentUser, {
          targetColumnId,
        });
        sendJson(res, 200, result);
        return true;
      }
    }

    const kanbanBoardMatch = pathname.match(/^\/api\/gestao\/kanban\/boards\/([^/]+)$/);
    if (kanbanBoardMatch) {
      const boardId = safeDecodeId(kanbanBoardMatch[1]);
      if (method === 'PUT' || method === 'PATCH') {
        const body = await readObjectBody(req, readJsonBody);
        const board = gestaoDb.updateKanbanBoard(boardId, currentUser, body as any);
        sendJson(res, 200, { board });
        return true;
      }
      if (method === 'DELETE') {
        const body = await readObjectBody(req, readJsonBody);
        const cardAction =
          (urlObj.searchParams.get('cardAction') as any) ?? body.cardAction;
        const targetBoardId =
          urlObj.searchParams.get('targetBoardId') ?? body.targetBoardId;
        const result = gestaoDb.deleteKanbanBoard(boardId, currentUser, {
          cardAction,
          targetBoardId,
        });
        sendJson(res, 200, result);
        return true;
      }
    }

    // 3. POPs
    if (pathname === '/api/gestao/pops' && method === 'GET') {
      const pops = gestaoDb.listPops(currentUser);
      sendJson(res, 200, { pops });
      return true;
    }

    if (pathname === '/api/gestao/pops' && method === 'POST') {
      const body = await readObjectBody(req, readJsonBody);
      const pop = gestaoDb.createPop(currentUser, body as any);
      sendJson(res, 201, { pop });
      return true;
    }

    const popMatch = pathname.match(/^\/api\/gestao\/pops\/([^/]+)$/);
    if (popMatch) {
      const popId = safeDecodeId(popMatch[1]);
      if (method === 'PUT' || method === 'PATCH') {
        const body = await readObjectBody(req, readJsonBody);
        const pop = gestaoDb.updatePop(popId, currentUser, body as any);
        sendJson(res, 200, { pop });
        return true;
      }
      if (method === 'DELETE') {
        gestaoDb.deletePop(popId, currentUser);
        sendJson(res, 200, { ok: true });
        return true;
      }
    }

    // 4. Schedule
    if (pathname === '/api/gestao/schedule' && method === 'GET') {
      const date = urlObj.searchParams.get('date') || undefined;
      const month = urlObj.searchParams.get('month') || undefined;
      const userId = urlObj.searchParams.get('userId') || undefined;
      const items = gestaoDb.listScheduleItems(currentUser, { date, month, userId });
      sendJson(res, 200, { items });
      return true;
    }

    if (pathname === '/api/gestao/schedule' && method === 'POST') {
      const body = await readObjectBody(req, readJsonBody);
      const item = gestaoDb.createScheduleItem(currentUser, body as any);
      sendJson(res, 201, { item });
      return true;
    }

    const scheduleMatch = pathname.match(/^\/api\/gestao\/schedule\/([^/]+)$/);
    if (scheduleMatch) {
      const itemId = safeDecodeId(scheduleMatch[1]);
      if (method === 'PUT' || method === 'PATCH') {
        const body = await readObjectBody(req, readJsonBody);
        const item = gestaoDb.updateScheduleItem(itemId, currentUser, body as any);
        sendJson(res, 200, { item });
        return true;
      }
      if (method === 'DELETE') {
        gestaoDb.deleteScheduleItem(itemId, currentUser);
        sendJson(res, 200, { ok: true });
        return true;
      }
    }

    // 5. Daily Reports
    if (pathname === '/api/gestao/daily-reports' && method === 'GET') {
      const date = urlObj.searchParams.get('date') || undefined;
      const month = urlObj.searchParams.get('month') || undefined;
      const userId = urlObj.searchParams.get('userId') || undefined;
      const reports = gestaoDb.listDailyReports(currentUser, { date, month, userId });
      sendJson(res, 200, { reports });
      return true;
    }

    if (pathname === '/api/gestao/daily-reports' && method === 'PUT') {
      const body = await readObjectBody(req, readJsonBody);
      const report = gestaoDb.upsertDailyReport(currentUser, body as any);
      sendJson(res, 200, { report });
      return true;
    }

    const dailyReportMatch = pathname.match(/^\/api\/gestao\/daily-reports\/([^/]+)$/);
    if (dailyReportMatch && method === 'DELETE') {
      const reportId = safeDecodeId(dailyReportMatch[1]);
      gestaoDb.deleteDailyReport(reportId, currentUser);
      sendJson(res, 200, { ok: true });
      return true;
    }

    sendJson(res, 404, { erro: 'Rota do Hub de Gestão não encontrada.' });
    return true;
  } catch (err: any) {
    if (err instanceof GestaoOperationError) {
      sendJson(res, err.status, { erro: err.message });
      return true;
    }
    sendJson(res, 500, { erro: err?.message || 'Erro interno no Hub de Gestão.' });
    return true;
  }
}
