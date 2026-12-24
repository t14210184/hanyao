# WP5b P1-06 — dormant URL privacy policy

**NOT_WIRED / NOT_BROWSER_VERIFIED / NOT_AUTHORIZED_FOR_PRODUCTION.**

The isolated `scrubUnapprovedOpenAIIngress` pure function is a candidate for a future
reviewed ingress authority. It never enables capture. It removes named
`oppref` query fields (including case variants and single-encoded key variants),
preserves other query segments in byte order including repetitions, and declines
ambiguous/malformed requests without returning the input. Its accepted URI subset
is deliberately narrow. It is not a general redirect validator or a universal
sensitive-data scanner. In particular it does not detect arbitrary references
embedded inside other parameter values, valid anchors, paths, bodies, or headers.

No runtime code imports it; no browser, server, GTM, DNS, Ads, network, persistence,
logging, or LINE changes are made here. Existing measurement/capture flags stay OFF.
The existing capture entry does not need to read a URL when OFF. Tests use
synthetic constants only; this candidate URL parser is not a change to that entry.

Future deployment requires an explicit owner-approved boundary and independent
verification before any real traffic:
1. Decide whether to reject ambiguous advertising entry outright or use a
   clean-URL navigation. Define permitted origins/routes and failure behavior.
   BLOCK must suppress third-party execution, not fall back to the original
   URL or leak it through an error or redirect header. No automatic downgrade
   that silently rewrites or drops ordinary Google attribution.
2. A redirect or history replacement alone is not containment: first request
   URLs, CDN/edge logs, error collectors, browser history, referrers,
   service workers and existing JS can already have access. Verify request
   recording/retention/access policies and pre-script ordering; no logging raw
   identifiers. A redirect response needs a suitable no-store and referrer policy.
3. GTM script access is separate from loading its initial script URL.
   Review all actual tags/triggers, dataLayer, URL/page_location, query/DOM
   variables, consent defaults and referrer behavior; ensure no raw identifier
   reaches Google or another supplier. Verify actual published container and
   browser network with synthetic tokens, including redirects and errors.
4. Verify canonical clean route and decoded Google attribution compatibility
   (including duplicates, encoded values, query order, repeat entry), plus
   actual LINE contact and no unintended conversion. Use isolated fixtures;
   no real inquiry, identifier, or provider write.
5. Obtain separate approval before configuring any trusted occurrence/consent
   authority or live capture, submitting events, changing production GTM/GA4,
   CDN logs/rules, or deploying. This module neither supplies nor verifies that
   authority and must not be used as an authorization signal.

A local URL test passing cannot prove any production request or tag is private.
