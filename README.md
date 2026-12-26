# ClinicHop — Backend

ClinicHop Backend is a REST API built with Node.js, Express.js, and MongoDB. It powers the ClinicHop healthcare appointment and consultation management platform through authentication, role-based authorization, appointment scheduling, payment processing, AI assistance, and administrative operations.

The backend focuses on data integrity, secure access control, reliable payment verification, and structured healthcare management workflows.

## Live Links

- **Backend:** [https://clinic-hop-server.onrender.com](https://clinic-hop-server.onrender.com)
- **Frontend:** [https://clinic-hop-client.vercel.app](https://clinic-hop-client.vercel.app)
- **Frontend Repository:** [clinic-hop-client](https://github.com/fatemakhatun21/clinic-hop-client)
- **API Health Check:** [https://clinic-hop-server.onrender.com/api/health](https://clinic-hop-server.onrender.com/api/health)

## Key Features

### Authentication & Authorization

- Email/password authentication using Better Auth.
- Google OAuth integration.
- JWT-based API authorization.
- Role-based access control for Admin, Doctor, and Patient.
- Secure session management.
- User profile management and image uploads.

### Appointment & Specialist Management

- Doctor registration and professional profile management.
- Medical credential review and approval.
- Specialist search, filtering, sorting, and pagination.
- Consultation slot creation and availability management.
- Overlapping slot and double-booking prevention.
- Appointment booking, cancellation, and status tracking.
- Patient attendance and consultation management.
- Digital prescriptions and consultation notes.

### Payment Processing

- SSLCommerz sandbox payment integration.
- Server-side transaction verification.
- Payment success, failure, and cancellation handling.
- Transaction history and payment receipts.
- Duplicate payment protection.
- Synthetic customer information for sandbox transactions.

### Analytics & Administration

- MongoDB aggregation-based analytics.
- Doctor revenue and monthly appointment statistics.
- Patient reviews and dynamic doctor ratings.
- Platform-wide user and appointment statistics.
- Medical department management.
- User suspension and reactivation.
- Transaction monitoring.
- Support ticket submission and administrative inbox.
- Dynamic homepage metrics and testimonials.

### AI Health Assistant

- Groq Cloud API integration.
- Powered by the `openai/gpt-oss-20b` model.
- Interactive English and Bengali health education.
- Contextual follow-up conversations.
- Medical department recommendations.
- Available specialist matching from MongoDB.
- Rate limiting, privacy safeguards, and medical safety controls.

## Technology Stack

| Category | Technologies |
| --- | --- |
| Runtime | Node.js |
| Framework | Express.js |
| Database | MongoDB, MongoDB Atlas |
| Authentication | Better Auth, Google OAuth |
| Authorization | JWT, RBAC |
| Payment Gateway | SSLCommerz Sandbox |
| Artificial Intelligence | Groq Cloud API |
| Image Hosting | ImgBB |
| Deployment | Render |

## Test Credentials

The following demonstration accounts can be used through the ClinicHop frontend to evaluate role-based functionality.

| Role | Email | Password |
| --- | --- | --- |
| Admin | fatemakhatun@admin.com | `fatemaKHATUN2114@#@` |
| Doctor / Operator | doctor@clinichop.example | `ClinicHopDoctor26!` |
| Patient | patient@clinichop.example | `ClinicHopPatient26!` |

These accounts are intended for demonstration and academic evaluation.

## Local Setup

### Prerequisites

- Node.js 22.9.0 or later
- npm
- MongoDB

### 1. Clone the repository

```bash
git clone https://github.com/fatemakhatun21/clinic-hop-server.git
cd clinic-hop-server
```

### 2. Install dependencies

```bash
npm ci
```

### 3. Configure environment variables

Copy the existing `.env.example` file to `.env` and configure the required values.

```env
PORT=5000
MONGODB_URI=
DB_NAME=clinichop_db

CLIENT_URL=http://localhost:3000
BETTER_AUTH_URL=http://localhost:5000
BETTER_AUTH_SECRET=

GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=

IMGBB_API_KEY=

SSLCOMMERZ_STORE_ID=
SSLCOMMERZ_STORE_PASSWORD=
SSLCOMMERZ_IS_LIVE=false

GROQ_API_KEY=
AI_DEMO_ENABLED=false
```

Keep all private API keys, database credentials, and authentication secrets outside version control.

### 4. Start the server

```bash
npm start
```

For development with automatic restart:

```bash
npm run dev
```

### 5. Verify the server

Visit http://localhost:5000/api/health.

Expected response:

```json
{
  "status": "ok"
}
```

## Security & Data Integrity

- JWT-protected API endpoints.
- Role-based authorization middleware.
- OAuth state verification.
- Trusted origin validation and CSRF protection.
- Secure production cookies.
- Input validation and rate limiting.
- Application security headers.
- Appointment collision prevention.
- Server-side payment validation.
- Environment-based secret management.

## Deployment

The backend is hosted on Render, with MongoDB Atlas providing database services. The frontend is independently deployed on Vercel.

SSLCommerz operates in sandbox mode, while Groq AI functionality is subject to provider usage limits.

ClinicHop is an academic demonstration platform. Medical profiles, consultations, and payments are intended for software evaluation rather than actual healthcare services.

---

**ClinicHop — Backend API**