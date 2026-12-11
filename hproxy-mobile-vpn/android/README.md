# Android client status

This directory is reserved for the standalone BODEX Mobile VPN Android application (applicationId: com.bodex.mobilevpn).

The native tunnel cannot be honestly marked complete yet: HevSocks5Tunnel must be built from its pinned upstream source for arm64-v8a and armeabi-v7a and packaged under jniLibs. The current legacy Android client is not copied here because it hardcodes the old Proxy-Seller endpoint and Worker.

No API key belongs in this Android project. The app will call only the BODEX Worker after customer authentication is implemented.
