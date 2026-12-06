# 🏥 Doctor Tracker — Backend API

### Secure, Scalable & RESTful Backend for Doctor Tracker

Doctor Tracker Backend is a RESTful API server built with Node.js, Express.js, and MongoDB. It powers the Doctor Tracker healthcare management platform by providing authentication, role-based authorization, doctor and patient management, medical articles, doctor-following functionality, activity tracking, and dashboard analytics.

The backend follows a modular architecture with centralized middleware, request validation, reusable utilities, and database management to maintain clean, scalable, and maintainable server-side code.

---

## 🌐 Live Application & Repositories

| Resource | URL |
|---|---|
| Live Frontend | [Doctor Tracker](https://doctor-tracker-xi-seven.vercel.app/) |
| Live Backend | [Doctor Tracker API](https://doctor-tracker-server-steel.vercel.app/) |
| Backend Repository | [GitHub Repository](https://github.com/Rumi-Parvez/doctor-tracker-server) |
| Frontend Repository | [Frontend Repository](https://github.com/Rumi-Parvez/doctor-tracker) |

---

# 1. 🚀 API Overview

Doctor Tracker Backend provides the server-side functionality required by the Doctor Tracker frontend.

It handles authentication, authorization, data validation, database operations, business logic, and API responses.

## Core Modules

| Module | Description |
|---|---|
| Authentication | Registration, login, session management, and authentication |
| Users | User information and account management |
| Doctors | Doctor information and management |
| Patients | Patient records and management |
| Articles | Medical article management |
| Categories | Article category management |
| Follows | Doctor-following functionality |
| Activities | Application activity tracking |
| Analytics | Dashboard statistics and data aggregation |

---

# 2. ✨ Key Features

## 🔐 Authentication & Authorization

- Better Auth integration.
- Secure authentication management.
- Authentication middleware.
- Role-based authorization.
- Protected API endpoints.
- User access control.
- Session management.

## 👨‍⚕️ Doctor Management

- Retrieve doctor information.
- Access individual doctor profiles.
- Manage doctor-related information.
- Retrieve associated patients.
- Support doctor-related dashboard functionality.

## 🧑‍🤝‍🧑 Patient Management

- Retrieve patient information.
- Access individual patient records.
- Update patient-related information.
- Manage patient care information.
- Track patient care-status history.

## 📰 Article Management

- Create and manage medical articles.
- Retrieve article information.
- Access individual articles.
- Organize articles by categories.
- Support article-related functionality.

## ❤️ Doctor Following

- Follow doctors.
- Unfollow doctors.
- Retrieve following information.
- Track doctor-patient following relationships.

## 📊 Dashboard Analytics

- Dashboard statistics.
- Doctor and patient-related analytics.
- Activity-based information.
- Aggregated application data.
- Date-based statistics where implemented.

## 🛡️ Security & Validation

- Helmet security middleware.
- CORS configuration.
- Request rate limiting.
- Zod request validation.
- Centralized error handling.
- Authentication and role middleware.
- Environment-based configuration.

---

# 3. 🛠️ Technology Stack

| Technology | Purpose |
|---|---|
| Node.js | JavaScript runtime |
| Express.js 5 | Backend web framework |
| MongoDB | NoSQL database |
| Mongoose 9 | MongoDB object modeling |
| Better Auth | Authentication |
| Better Auth Mongo Adapter | MongoDB integration for Better Auth |
| Zod 4 | Request validation |
| Helmet | HTTP security headers |
| CORS | Cross-origin resource sharing |
| Express Rate Limit | API rate limiting |
| dotenv | Environment variable management |
| Morgan | HTTP request logging |

### Development Environment

- JavaScript ES Modules.
- Node.js Watch Mode.
- npm.
- Vercel Serverless Deployment.

---

# 4. 🏗️ System Architecture

Doctor Tracker uses a separated frontend and backend architecture.

The Next.js frontend communicates with the Express backend through RESTful API endpoints.

## Architecture Diagram

```text
                  CLIENT APPLICATION
                          |
                          v
                  NEXT.JS FRONTEND
                 React + TypeScript
                          |
                          |
                    REST API CALLS
                          |
                          v
                  EXPRESS BACKEND
                          |
             +------------+------------+
             |            |            |
             v            v            v
         AUTH MODULE   API MODULES   MIDDLEWARES
             |            |            |
             |       +----+----+       |
             |       |    |    |       |
             |       v    v    v       |
             |   DOCTORS PATIENTS      |
             |   ARTICLES ANALYTICS    |
             |   USERS   ACTIVITIES    |
             |       |                 |
             +-------+-----------------+
                          |
                          v
                    MONGODB DATABASE
                          |
                          v
                    JSON RESPONSE
                          |
                          v
                   NEXT.JS FRONTEND
```

## Request Lifecycle

1. The frontend sends an HTTP request to the backend.
2. Express receives the incoming request.
3. Global middleware processes the request.
4. Authentication middleware verifies the user's authentication when required.
5. Role middleware checks authorization when required.
6. Validation middleware validates incoming request data.
7. The appropriate route and controller handle the request.
8. Database operations are performed through MongoDB and Mongoose.
9. The server returns a structured JSON response.
10. The frontend processes and displays the response.

---

# 5. 📁 Backend Project Structure

```text
doctor-tracker-server/
│
├── api/
│   └── index.js
│
├── src/
│   │
│   ├── auth/
│   │   ├── auth.js
│   │   ├── authMiddleware.js
│   │   ├── authService.js
│   │   └── roleMiddleware.js
│   │
│   ├── config/
│   │   ├── cors.js
│   │   ├── database.js
│   │   └── env.js
│   │
│   ├── middlewares/
│   │   ├── error.middleware.js
│   │   ├── rate-limit.middleware.js
│   │   └── validate.middleware.js
│   │
│   ├── models/
│   │   ├── activity.model.js
│   │   ├── article.model.js
│   │   ├── care-status-history.model.js
│   │   ├── category.model.js
│   │   ├── follow.model.js
│   │   └── user.model.js
│   │
│   ├── modules/
│   │   ├── activities/
│   │   ├── analytics/
│   │   ├── articles/
│   │   ├── auth/
│   │   ├── categories/
│   │   ├── doctors/
│   │   ├── follows/
│   │   ├── patients/
│   │   └── users/
│   │
│   ├── seeds/
│   │   └── seed.js
│   │
│   ├── services/
│   │
│   ├── utils/
│   │   ├── api-response.js
│   │   ├── async-handler.js
│   │   ├── constants.js
│   │   ├── pagination.js
│   │   └── slug.js
│   │
│   ├── app.js
│   └── server.js
│
├── tests/
│   └── smoke.js
│
├── .env.example
├── .gitignore
├── package.json
├── package-lock.json
├── vercel.json
└── README.md
```

## Folder Responsibilities

### `api/`

Contains the serverless entry point used for deployment platforms such as Vercel.

### `src/auth/`

Contains authentication-related functionality.

- `auth.js` — Better Auth configuration.
- `authMiddleware.js` — Authentication verification.
- `authService.js` — Authentication service logic.
- `roleMiddleware.js` — Role-based authorization.

### `src/config/`

Contains application configuration.

- `cors.js` — CORS configuration.
- `database.js` — MongoDB connection.
- `env.js` — Environment configuration.

### `src/middlewares/`

Contains reusable Express middleware.

- `error.middleware.js` — Centralized error handling.
- `rate-limit.middleware.js` — API request rate limiting.
- `validate.middleware.js` — Request validation.

### `src/models/`

Contains MongoDB data models.

- `activity.model.js`
- `article.model.js`
- `care-status-history.model.js`
- `category.model.js`
- `follow.model.js`
- `user.model.js`

### `src/modules/`

Contains domain-specific application modules.

Each module separates its API routes, controllers, and validation logic where applicable.

| Module | Responsibility |
|---|---|
| activities | Activity tracking |
| analytics | Dashboard statistics |
| articles | Medical article management |
| auth | Authentication endpoints |
| categories | Article categories |
| doctors | Doctor management |
| follows | Doctor-following functionality |
| patients | Patient management |
| users | User management |

### `src/seeds/`

Contains scripts for initializing or inserting sample database data.

### `src/services/`

Contains shared business logic and external service integrations.

### `src/utils/`

Contains reusable helper functions.

- `api-response.js` — Standardized API responses.
- `async-handler.js` — Async error handling.
- `constants.js` — Shared application constants.
- `pagination.js` — Pagination utilities.
- `slug.js` — Slug generation utilities.

### `src/app.js`

Initializes the Express application, middleware, and API routes.

### `src/server.js`

Starts the local HTTP server and initializes the application.

### `api/index.js`

Provides the serverless entry point for deployment.

### `tests/smoke.js`

Contains basic smoke tests for checking server functionality.

---

# 6. ⚙️ Developer Documentation — Local Installation

Follow these instructions to run the backend locally.

## Prerequisites

Make sure you have installed:

- Node.js 20.9 or later.
- npm.
- Git.
- MongoDB Atlas account or a local MongoDB installation.
- Visual Studio Code (recommended).

Check your installed versions:

```bash
node -v
npm -v
git --version
```

## Step 1: Clone the Repository

```bash
git clone https://github.com/Rumi-Parvez/doctor-tracker-server.git
```

Navigate into the project directory:

```bash
cd doctor-tracker-server
```

## Step 2: Install Dependencies

```bash
npm install
```

This installs all required packages from `package.json`.

## Step 3: Configure Environment Variables

Create a `.env` file in the root directory.

Copy the example environment file:

**Windows CMD:**

```cmd
copy .env.example .env
```

**PowerShell:**

```powershell
Copy-Item .env.example .env
```

**Linux / macOS:**

```bash
cp .env.example .env
```

Configure all required environment variables according to the actual `.env.example` and `src/config/env.js` files.

Example configuration:

```env
NODE_ENV=development
PORT=5000

MONGODB_URI=your_mongodb_connection_string

CLIENT_URL=http://localhost:3000

BETTER_AUTH_SECRET=your_secure_secret
BETTER_AUTH_URL=http://localhost:5000
```

**Important:** The variables above illustrate a typical configuration. Use the exact variable names expected by your actual backend implementation. Do not add or rename variables without checking `src/config/env.js`.

### Environment Variable Responsibilities

| Variable | Purpose |
|---|---|
| NODE_ENV | Application environment |
| PORT | Local Express server port |
| MONGODB_URI | MongoDB connection URI |
| CLIENT_URL | Allowed frontend origin |
| BETTER_AUTH_SECRET | Better Auth secret |
| BETTER_AUTH_URL | Better Auth server URL |

Your actual configuration may contain additional variables.

## Step 4: Configure MongoDB

Doctor Tracker uses MongoDB for database operations.

You can use:

- MongoDB Atlas.
- Local MongoDB installation.

For MongoDB Atlas:

1. Create a MongoDB Atlas account.
2. Create a database cluster.
3. Configure database access.
4. Configure network access.
5. Copy your MongoDB connection string.
6. Add it to the backend `.env` file.

Example:

```env
MONGODB_URI=mongodb+srv://USERNAME:PASSWORD@CLUSTER.mongodb.net/doctor_tracker
```

Replace the example values with your actual database credentials.

## Step 5: Start the Backend Development Server

Run:

```bash
npm run dev
```

The development server uses Node.js Watch Mode and automatically restarts when source files change.

If your configured port is `5000`, the backend will be available at:

```text
http://localhost:5000
```

---

# 7. 📜 Available NPM Commands

The following commands are defined in the project's `package.json`.

| Command | Description |
|---|---|
| `npm install` | Install project dependencies |
| `npm run dev` | Start development server with Node.js watch mode |
| `npm start` | Start production server |
| `npm run seed` | Execute database seeding script |
| `npm run smoke` | Run smoke tests |
| `npm test` | Execute the configured test script |

### Development

```bash
npm run dev
```

### Production

```bash
npm start
```

### Database Seeding

```bash
npm run seed
```

**Note:** Review `src/seeds/seed.js` before running this command. It may insert or modify database records.

### Smoke Testing

```bash
npm run smoke
```

### Run Tests

```bash
npm test
```

The current test script runs the smoke test.

---

# 8. 🔌 API Modules & Endpoints

Doctor Tracker exposes RESTful APIs organized by application modules.

The following table describes the API resource groups. Exact endpoint paths and supported HTTP methods should follow the route definitions in `src/modules/`.

| API Module | Responsibility |
|---|---|
| Authentication | Registration, login, and authentication |
| Users | User information and management |
| Doctors | Doctor records and profiles |
| Patients | Patient records and care management |
| Articles | Medical article operations |
| Categories | Article category operations |
| Follows | Follow and unfollow operations |
| Activities | Activity records |
| Analytics | Dashboard statistics |

### Example REST API Design

The following are illustrative endpoint conventions, not a verified list of implemented routes.

| Method | Example Endpoint | Purpose |
|---|---|---|
| GET | `/api/doctors` | Retrieve doctors |
| GET | `/api/doctors/:id` | Retrieve a doctor |
| POST | `/api/doctors` | Create a doctor |
| PATCH | `/api/doctors/:id` | Update a doctor |
| DELETE | `/api/doctors/:id` | Delete a doctor |
| GET | `/api/patients` | Retrieve patients |
| GET | `/api/patients/:id` | Retrieve a patient |
| POST | `/api/patients` | Create a patient |
| PATCH | `/api/patients/:id` | Update a patient |
| DELETE | `/api/patients/:id` | Delete a patient |
| GET | `/api/analytics` | Retrieve analytics |

Refer to the actual route files for the exact endpoint paths and request formats.

---

# 9. 🔐 Authentication & Authorization

Better Auth is used to handle the authentication system.

Authentication and authorization are separated into reusable modules.

### Authentication

The authentication system handles:

- User authentication.
- Session management.
- Authentication verification.
- Protected resources.

### Authorization

Role-based authorization controls access to protected resources.

The backend uses dedicated middleware:

```text
src/auth/
├── auth.js
├── authMiddleware.js
├── authService.js
└── roleMiddleware.js
```

### Security Responsibilities

- Verify authenticated users.
- Restrict protected endpoints.
- Check user permissions.
- Validate incoming requests.
- Apply rate limits.
- Handle authentication errors.

**Security note:** All sensitive authorization decisions must be enforced on the backend, not only through frontend route protection.

---

# 10. 🧠 Technical Decisions

## Decision 1: Modular Architecture with Express.js

**Problem:**

As the application grows, placing all routes, controllers, and business logic in a single file makes the code difficult to maintain and extend.

**Decision:**

The backend uses a modular architecture that separates functionality by domain.

For example:

```text
src/modules/
├── doctors/
├── patients/
├── articles/
├── analytics/
├── auth/
└── users/
```

**Benefits:**

- Better code organization.
- Separation of concerns.
- Easier maintenance.
- Reusable business logic.
- Independent feature development.
- Improved scalability.

## Decision 2: Zod for Request Validation

**Problem:**

API requests may contain missing, invalid, or incorrectly formatted data.

Accepting unvalidated input can cause unexpected application errors and inconsistent database records.

**Decision:**

Zod is used to define request validation schemas.

**Benefits:**

- Structured validation rules.
- Reusable validation schemas.
- Clear validation errors.
- Improved API reliability.
- Consistent request handling.

Validation is applied through reusable middleware.

---

# 11. 📈 Performance & Database Optimization

The backend is organized to support efficient data operations.

Optimization considerations include:

- Reusable pagination utilities.
- Efficient MongoDB queries.
- Appropriate database indexes.
- Request validation.
- Centralized error handling.
- Rate limiting.
- Efficient API responses.
- MongoDB aggregation for analytics where appropriate.

### Pagination

The shared pagination utility is located at:

```text
src/utils/pagination.js
```

Pagination helps reduce the amount of data returned in a single API request.

### Analytics

Dashboard analytics are organized under:

```text
src/modules/analytics/
```

This keeps aggregation and statistics-related functionality separate from other domain modules.

---

# 12. 🛡️ Security Practices

The backend includes several security-related components.

| Component | Responsibility |
|---|---|
| Helmet | HTTP security headers |
| CORS | Cross-origin access configuration |
| Rate Limiting | Request frequency control |
| Better Auth | Authentication |
| Role Middleware | Authorization |
| Zod | Request validation |
| Error Middleware | Centralized error handling |
| Environment Variables | Secret configuration |

### Security Recommendations

- Keep `.env` out of version control.
- Never expose authentication secrets.
- Use HTTPS in production.
- Configure CORS for trusted origins.
- Validate all incoming data.
- Restrict sensitive API operations.
- Use secure cookie settings in production.

---

# 13. 🚢 Deployment — Vercel

Doctor Tracker Backend is deployed on Vercel.

**Production API:**

https://doctor-tracker-server-steel.vercel.app/

The project includes a serverless entry point:

```text
api/index.js
```

And deployment configuration:

```text
vercel.json
```

### Deployment Steps

1. Push the backend code to GitHub.
2. Import the backend repository into Vercel.
3. Configure the production environment variables.
4. Configure MongoDB connection settings.
5. Configure Better Auth settings.
6. Configure allowed frontend origins.
7. Deploy the application.
8. Verify the API endpoints.

### Important Deployment Considerations

- The serverless entry point must export the Express application in the format expected by the deployment platform.
- Do not start a separate long-running listener inside the serverless entry point.
- Ensure database connections are handled appropriately in serverless environments.
- Configure the correct production authentication URL.
- Keep frontend and backend origins synchronized.

The local server bootstrap and serverless entry point serve different deployment purposes.

---

# 14. 🧪 Testing & Quality Assurance

The project includes a basic smoke testing setup.

```text
tests/
└── smoke.js
```

Run the smoke test:

```bash
npm run smoke
```

Or:

```bash
npm test
```

### Recommended Testing Checklist

- [ ] Backend starts successfully.
- [ ] MongoDB connection works.
- [ ] Authentication works.
- [ ] Unauthorized requests are rejected.
- [ ] Role-based permissions work.
- [ ] Doctor APIs work.
- [ ] Patient APIs work.
- [ ] Article APIs work.
- [ ] Category APIs work.
- [ ] Following functionality works.
- [ ] Activity tracking works.
- [ ] Analytics endpoints work.
- [ ] Request validation works.
- [ ] Rate limiting works.
- [ ] Error handling works.
- [ ] Smoke tests pass.
- [ ] Production deployment works.

---

# 15. 🔗 Related Project

Doctor Tracker consists of two separate repositories.

### Frontend

Next.js, React, and TypeScript-based application.

https://github.com/Rumi-Parvez/doctor-tracker

### Backend

Node.js, Express.js, and MongoDB-powered REST API.

https://github.com/Rumi-Parvez/doctor-tracker-server

### Live Application

https://doctor-tracker-xi-seven.vercel.app/

---

# 16. 🤝 Contributing

Contributions, suggestions, and improvements are welcome.

To contribute:

1. Fork the repository.
2. Create a new feature branch.
3. Implement your changes.
4. Test the implementation.
5. Commit your changes.
6. Push your branch.
7. Submit a pull request.

Example:

```bash
git checkout -b feature/new-feature

git add .

git commit -m "feat: add new feature"

git push origin feature/new-feature
```

---

# 👨‍💻 Developer

**Rumi Parvez**

Full-Stack Web Developer

Doctor Tracker Backend is developed and maintained by **Rumi Parvez**, with a focus on building secure, maintainable, and scalable backend applications using modern JavaScript technologies.

| Profile | Link |
|---|---|
| GitHub | [Rumi-Parvez](https://github.com/Rumi-Parvez) |
| LinkedIn | [Rumi Parvez](https://linkedin.com/in/rumi-parvez-dev) |
| Portfolio | [Personal Portfolio](https://rumiparvez.openyhool.com) |

### Project Links

- [Live Application](https://doctor-tracker-xi-seven.vercel.app/)
- [Frontend Repository](https://github.com/Rumi-Parvez/doctor-tracker)
- [Backend Repository](https://github.com/Rumi-Parvez/doctor-tracker-server)

---

<p align="center">
  <strong>Built with ❤️ by Rumi Parvez</strong>
  <br />
  <sub>Doctor Tracker — Secure APIs for Better Healthcare Management.</sub>
</p>