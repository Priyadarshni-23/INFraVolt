# INFraVolt

INFraVolt is a responsive public landing page and an authentication foundation for an electricity infrastructure planning platform. Its visual system uses Playfair Display headings, Inter body text, warm ivory surfaces and a forest-green primary palette, with a persistent light/dark theme.

## Run locally

```sh
npm install
npm run dev
```

The app uses React, Vite, Tailwind CSS, React Router, Lucide icons, Framer Motion and Firebase. Google Fonts provides Inter and Playfair Display. Infrastructure maps and capability graphics are original, schematic illustrations; they do not represent live data.

## Firebase setup

Authentication is intentionally unconfigured until a Firebase project is supplied:

1. Copy `.env.example` to `.env.local` and fill in the Firebase web-app values and App Check site key. The frontend exports its Realtime Database connection as `database` from `src/services/firebase/firebaseConfig.js`.
2. In Firebase Console, enable Email/Password Authentication, create Firestore, set authorized domains, and configure reCAPTCHA v3 App Check for the web app.
3. Use Firebase CLI to select the project and deploy `firestore.rules` and `functions`.
4. Assign the initial `super_admin` custom claim from a trusted Admin SDK environment. There is deliberately no public or client-side way to grant that role.

Organization self-registration creates a pending electricity-department account after email verification. An existing active organization can issue one-time invitation codes for engineer and field-surveyor accounts; the code must be delivered to the invitee by an authorized administrator. The backend assigns roles, verifies invitation expiry and use, and controls account approval. Passwords are handled only by Firebase Authentication and are never written to Firestore. App Check is enforced for deployed callable functions; it is disabled only for local Functions Emulator use.

`VITE_` values are included in the frontend bundle and are visible to browser users; `.env.local` keeps them out of source control, but does not make them secrets. Protect Realtime Database and Firestore data with Firebase Security Rules, and keep Admin SDK service-account credentials out of the frontend.

For local emulator use, set `VITE_USE_FIREBASE_EMULATORS=true` in `.env.local`, then start the Auth, Functions, Firestore and Realtime Database emulators with `firebase emulators:start --only auth,functions,firestore,database`. Firebase web-app values (including a project ID) are still required.

The app includes protected role routes, but dashboard functionality is not part of this phase. Firebase sign-in, email verification, password reset and callable registration flows require a configured Firebase project and are not live-tested in this repository.

## Design tokens

- Forest: `#29483B`
- Charcoal: `#242A27`
- Ivory: `#F7F5EF`
- Sage: `#A7B7A5`
- Terracotta accent: `#C77D5A`
