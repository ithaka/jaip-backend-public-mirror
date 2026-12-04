## 🏗️ Architecture Overview

The JAIP Backend is built with modern Node.js technologies:

- **Framework**: Fastify with TypeScript
- **Database**: PostgreSQL with Prisma ORM
- **Authentication**: Custom session management + session-service integration
- **Deployment**: Kubernetes with Polaris service discovery
- **Infrastructure**: AWS RDS, S3, Parameter Store

## Subdomain Management

The API provides subdomain validation to support organization-specific patterns across different institutional deployments.

- **Validation endpoint**: `/api/v2/subdomains/validate`
- **Predefined lists**: Admin (`pep-admin`, `admin.pep`) and student (`pep`, `www.pep`) subdomains
- **Dynamic configuration**: Database queries for additional subdomain validation
- **Multi-tenant support**: Different user types and institutional configurations via subdomain routing

## Discipline Approvals

Approvals for mapped pseudo-parent disciplines also apply to their child disciplines. Search result statuses and PDF, page, and metadata access checks use the same bulk-status lookup to include these pseudo-parent approvals, even when an item's metadata contains only a pseudo-child code.

Individual denials and subscribed restricted-list entries still block access. A revoked parent approval does not grant access.

## 📈 Monitoring & Operations

### Health Checks

- **Liveness**: `/healthchecks/liveness`
- **Readiness**: `/healthchecks/readiness`

### Logging

- Structured logging with configurable levels
- Request/response logging via Fastify
- Error tracking and reporting

### Data Sources

#### ITHAKA Services

Note that the development versions of ITHAKA services may differ significantly in content from the productions versions, though functionality should remain consistent. This means that things like search results and discipline lists may not align with the production site.

#### AWS

##### Database

See the Database documentation for more information on the databases.

##### S3

Some material, specifically material in custom collections like reentry documents, is stored in S3. The paths are keyed to `test` and `prod` environments. Content can therefore be expected to differ based on environment.

##### Parameter Store

Various passwords and API keys are held in Parameter Store. They are keyed to jaip and to `test` and `prod` environments. Content can therefore be expected to differ based on environment.
