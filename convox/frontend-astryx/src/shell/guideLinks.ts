/**
 * ConvoCX knowledge-base setup guides.
 *
 * Apps guides are public (workspace admins/customers can open them); Services
 * OAuth guides are private admin docs. The help-centre content task publishes
 * matching slugs with screenshots.
 */
export const KNOWLEDGE_BASE_URL = 'https://convocx.com/knowledge-base';

export function appSetupGuideUrl(appId: string): string {
  return `${KNOWLEDGE_BASE_URL}/apps/${appId}`;
}

export function serviceSetupGuideUrl(serviceId: string): string {
  return `${KNOWLEDGE_BASE_URL}/services/${serviceId}`;
}
