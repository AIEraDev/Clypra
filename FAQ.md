# Clypra FAQ

## Is Clypra completely free?

Yes. Clypra's desktop editor and the mobile application are intended to remain completely free and open source. There are no subscriptions, mandatory payments, paid export limits, or paid editing tiers.

## Are there subscriptions or premium editing features?

No. Clypra does not use a freemium, Pro, or subscription model. Editing features are not gated by payment status or an entitlement check.

## Are exported videos watermarked?

No automatic Clypra watermark is added by the desktop export pipeline. User-added image, text, or logo layers remain part of the project like any other edit.

## Do exports require payment?

No. Desktop exports use the local native compositor and bundled FFmpeg/FFprobe runtime without a payment or subscription check. Mobile Capacitor builds currently have a separate implementation limitation: local video rendering is not available yet, cloud rendering is disabled, and the mobile export dialog can export a project file for later rendering.

## Can I use Clypra for commercial projects?

Yes. Clypra's own source code is MIT-licensed, and the MIT license permits commercial use, modification, and redistribution subject to its notice and warranty terms. Media, fonts, templates, and other third-party assets may have their own terms; review the applicable notices before redistributing them.

## Is the source code available?

Yes. The desktop/mobile application source and the shared open-source packages are published in the Clypra repositories. The separately deployed API service is infrastructure for public catalogs, optional account-backed sync, and administration; it is not required to open, edit, save, or export a desktop project locally.

## Can I modify and redistribute Clypra?

Yes, for the Clypra code covered by the MIT license. Preserve the copyright and license notices, and review third-party notices for bundled dependencies and assets. The Clypra name and logos may have separate trademark considerations.

## Does Clypra require an account?

No for core editing, project saving, preview, or desktop export. The desktop editor has an optional account-backed private-library sync feature; device-only storage remains available without an account. Mobile core editing is also not documented as requiring an account.

## Does Clypra require an internet connection?

No for the local desktop editing and export path. Network access may be used for optional catalogs, updates, telemetry where consent/configuration permits, or private-library sync. Mobile Capacitor features that depend on the optional catalog or cloud-render path may require network access and are not a substitute for offline local video export.

## Are desktop and mobile equally free?

Yes in product philosophy: neither platform has a paid tier, subscription, watermark, or payment gate. They are not currently feature-identical. Desktop has verified local video export code; Capacitor mobile video export remains an open release-readiness item and must not be advertised as production-verified until it has a working local or independently justified render path.

## What happens if the original maintainers stop development?

The MIT-licensed application and shared packages can be forked, modified, and redistributed under the license terms. Separately hosted services may require a replacement or self-hosted implementation, but local desktop editing and export do not depend on a paid Clypra account.
