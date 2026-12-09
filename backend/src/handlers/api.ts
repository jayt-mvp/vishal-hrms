import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { route } from '../router.ts';

/** Lambda entry for every REST route (API Gateway REST, Cognito authorizer in front). */
export const handler = (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => route(event);
