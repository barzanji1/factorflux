# Invoice load-type selector fix

## Cause and changes

The shared selector updated controlled state correctly, but high-specificity
staff dialog button rules repainted the active chip as an ordinary button.
Only hover was visible. The selector now supplies the existing shared button
tokens for active background, foreground, border and hover. Its selected state
uses the current user accent and contrast-safe foreground, not legacy gray
neumorphic paint. Native buttons retain keyboard focus, disabled behavior and
`aria-pressed`; held pointer presses move the button down one pixel.

Create Invoice also preserves a deliberate choice when selecting a carrier
whose cargo default differs. Initial values are applied once per dialog opening,
not reapplied on parent renders with a fresh object. Closing resets the choice.
The existing multipart `metadata.loadType`, server enum validation and database
storage remain unchanged.

## Verification

- TypeScript and production build passed.
- 20 targeted regression tests passed, including shared staff controls,
  invoice holds/preflight, selector contracts and PostgreSQL persistence.
- Disposable PostgreSQL test validated and saved/read all four canonical values:
  `otr_load`, `dump_truck_ticket`, `hotshot`, `other`. Fixture transaction rolled back.
- Real Chromium browser fixture checked all four choices with pointer clicks,
  selection visibility after pointer exit, Space activation, pointer-down
  transform and manual selection surviving carrier selection.
- Browser exercised the actual Create Invoice form with fictional carrier/broker
  and PDF files. All four choices reached the existing multipart submission as
  their correct canonical values. The intercepted transport deliberately returned
  a validation error after capture to retain the form for the next assertion;
  no application invoice or provider request was created.
- Selector fit and selection were checked at desktop 1440px, tablet 820px and
  mobile 390px. No browser runtime exceptions.
- Application restarted and public login remained intact. Authenticated UI
  verification used isolated browser fixtures, not a real staff session.

Run:

```sh
node scripts/verify-load-type-selector.mjs
TEST_RUN_LABEL=load-type-selector TEST_FILES=client/src/components/load-type.test.ts,client/src/styles/ff-backoffice-controls.test.ts,server/services/invoiceLoadType.integration.test.ts,server/services/invoiceCreationHold.test.ts,server/services/invoicePreflight.test.ts node scripts/test-backend-isolated.mjs
npm run check -- --pretty false
npm run build
```

No database migration, authentication/notification change, push or deployment.
