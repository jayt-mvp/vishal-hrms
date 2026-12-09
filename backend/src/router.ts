import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { API_ROUTES, matchPath, type RouteKey } from '@hrms/shared';
import { userFromEvent, requirePermission, type AuthUser } from './lib/auth.ts';
import { HttpError, Reply, json, lowerHeaders, parseBody, type Handler } from './lib/http.ts';
import * as system from './routes/system.ts';
import * as users from './routes/users.ts';
import * as masters from './routes/masters.ts';
import * as settings from './routes/settings.ts';
import * as companies from './routes/companies.ts';
import * as employees from './routes/employees.ts';
import * as rejoin from './routes/rejoin.ts';
import * as employeeDocs from './routes/employeeDocs.ts';
import * as changeRequests from './routes/changeRequests.ts';
import * as shifts from './routes/shifts.ts';
import * as sites from './routes/sites.ts';

/** Every route in shared/routes.ts must have a handler – enforced by the type. */
const HANDLERS: Record<RouteKey, Handler> = {
  'GET /api/health': system.health,
  'GET /api/me': system.me,
  'GET /api/audit': system.auditList,
  'GET /api/account': users.myAccount,
  'PUT /api/account': users.updateMyAccount,
  'GET /api/users': users.list,
  'POST /api/users': users.create,
  'GET /api/users/{sub}': users.get,
  'PATCH /api/users/{sub}': users.update,
  'POST /api/users/{sub}/disable': users.disable,
  'POST /api/users/{sub}/enable': users.enable,
  'POST /api/users/{sub}/reset-password': users.resetPassword,
  'GET /api/sites': masters.sites.list,
  'POST /api/sites': masters.sites.create,
  'PUT /api/sites/{id}': masters.sites.update,
  'GET /api/sites/{id}/overview': sites.overview,
  'GET /api/sites/{id}/documents': sites.documents,
  'POST /api/sites/{id}/documents': sites.createDocument,
  'PUT /api/sites/{id}/documents/{docId}': sites.updateDocument,
  'GET /api/sites/{id}/documents/{docId}': sites.downloadDocument,
  'DELETE /api/sites/{id}/documents/{docId}': sites.deleteDocument,
  'POST /api/sites/{id}/documents/{docId}/rotate': sites.rotateDocumentUrl,
  'PUT /api/sites/{id}/documents/{docId}/rotate': sites.rotateDocument,
  'GET /api/devices': masters.devices.list,
  'POST /api/devices': masters.devices.create,
  'PUT /api/devices/{id}': masters.devices.update,
  'GET /api/shifts': shifts.list,
  'POST /api/shifts': shifts.create,
  'PUT /api/shifts/{id}': shifts.update,
  'POST /api/shifts/{id}/versions': shifts.createVersion,
  'PUT /api/shifts/{id}/versions/{date}': shifts.updateVersion,
  'DELETE /api/shifts/{id}/versions/{date}': shifts.deleteVersion,
  'POST /api/shifts/import': shifts.importTimings,
  'GET /api/contractors': masters.contractors.list,
  'POST /api/contractors': masters.contractors.create,
  'PUT /api/contractors/{id}': masters.contractors.update,
  'GET /api/designations': masters.designations.list,
  'POST /api/designations': masters.designations.create,
  'PUT /api/designations/{id}': masters.designations.update,
  'GET /api/holidays': masters.holidays.list,
  'POST /api/holidays': masters.holidays.create,
  'PUT /api/holidays/{id}': masters.holidays.update,
  'DELETE /api/holidays/{id}': masters.holidays.remove,
  'GET /api/employees': employees.list,
  'POST /api/employees': employees.create,
  'POST /api/employees/rejoin': rejoin.start,
  'POST /api/employees/{id}/rejoin/cancel': rejoin.cancel,
  'GET /api/employees/export': employees.exportRows,
  'GET /api/employees/{id}': employees.get,
  'PUT /api/employees/{id}': employees.update,
  'GET /api/employees/{id}/pii': employees.pii,
  'GET /api/employees/{id}/history': employees.history,
  'POST /api/employees/{id}/consent': employees.consent,
  'POST /api/employees/{id}/documents': employees.uploadUrl,
  'PUT /api/employees/{id}/documents/{doc}': employees.confirmUpload,
  'GET /api/employees/{id}/documents/{doc}': employees.downloadUrl,
  'DELETE /api/employees/{id}/documents/{doc}': employees.removeDocument,
  'POST /api/employees/{id}/documents/{doc}/rotate': employees.rotateUrl,
  'PUT /api/employees/{id}/documents/{doc}/rotate': employees.rotateConfirm,
  'POST /api/employees/{id}/submit': employees.submit,
  'POST /api/employees/{id}/approve': employees.approve,
  'POST /api/employees/{id}/reject': employees.reject,
  'POST /api/employees/{id}/exit': employees.exit,
  'DELETE /api/employees/{id}/exit': employees.cancelExit,
  'DELETE /api/employees/{id}': employees.remove,
  'GET /api/employees/{id}/other-documents': employeeDocs.list,
  'POST /api/employees/{id}/other-documents': employeeDocs.create,
  'PUT /api/employees/{id}/other-documents/{docId}': employeeDocs.update,
  'GET /api/employees/{id}/other-documents/{docId}': employeeDocs.download,
  'DELETE /api/employees/{id}/other-documents/{docId}': employeeDocs.remove,
  'POST /api/employees/{id}/other-documents/{docId}/rotate': employeeDocs.rotateUrl,
  'PUT /api/employees/{id}/other-documents/{docId}/rotate': employeeDocs.rotateConfirm,
  'POST /api/employees/{id}/shift': employees.changeShift,
  'GET /api/change-requests': changeRequests.list,
  'PUT /api/employees/{id}/change-request': changeRequests.save,
  'DELETE /api/employees/{id}/change-request': changeRequests.withdraw,
  'POST /api/employees/{id}/change-request/submit': changeRequests.submit,
  'POST /api/employees/{id}/change-request/documents': changeRequests.docUploadUrl,
  'PUT /api/employees/{id}/change-request/documents/{doc}': changeRequests.docConfirm,
  'GET /api/employees/{id}/change-request/documents/{doc}': changeRequests.docView,
  'POST /api/employees/{id}/change-request/approve': changeRequests.approve,
  'POST /api/employees/{id}/change-request/reject': changeRequests.reject,
  'GET /api/dashboard': employees.dashboard,
  'GET /api/companies': companies.list,
  'POST /api/companies': companies.create,
  'GET /api/companies/log': companies.log,
  'PUT /api/companies/{code}': companies.update,
  'GET /api/settings/attendance': settings.getAttendanceRules,
  'PUT /api/settings/attendance': settings.putAttendanceRules,
  'GET /api/settings/statutory': settings.getStatutory,
  'POST /api/settings/statutory': settings.createStatutory,
  'DELETE /api/settings/statutory/{id}': settings.deleteStatutory,
};

function resolve(event: APIGatewayProxyEvent) {
  // API Gateway gives the matched template in event.resource; locally we match the path.
  for (const r of API_ROUTES) {
    if (r.method !== event.httpMethod) continue;
    if (event.resource === r.path) return { route: r, params: (event.pathParameters ?? {}) as Record<string, string> };
    const params = matchPath(r.path, event.path);
    if (params) return { route: r, params };
  }
  return null;
}

export async function route(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  const requestId = event.requestContext?.requestId ?? 'local';
  try {
    const found = resolve(event);
    if (!found) throw new HttpError(404, 'not_found', `No route for ${event.httpMethod} ${event.path}`);
    const { route: r, params } = found;
    const headers = lowerHeaders(event.headers as Record<string, string | undefined>);

    let user = undefined as unknown as AuthUser;
    if (r.access !== 'public') {
      user = await userFromEvent(event, headers);
      if (r.access !== 'auth') requirePermission(user, r.access);
    }

    const query: Record<string, string> = {};
    for (const [k, v] of Object.entries(event.queryStringParameters ?? {})) if (v != null) query[k] = v;

    const out = await HANDLERS[`${r.method} ${r.path}` as RouteKey]({
      method: r.method,
      path: event.path,
      params,
      query,
      headers,
      body: parseBody(event),
      user,
      requestId,
      sourceIp: event.requestContext?.identity?.sourceIp,
      event,
    });
    if (out instanceof Reply) return json(out.status, out.body, out.headers);
    return json(200, out);
  } catch (e) {
    if (e instanceof HttpError) {
      return json(e.status, { error: e.code, message: e.message, details: e.details, requestId });
    }
    console.error(JSON.stringify({ level: 'error', requestId, path: event.path, error: String(e), stack: (e as Error)?.stack }));
    return json(500, { error: 'internal', message: 'Something went wrong. Quote this reference to support.', requestId });
  }
}
