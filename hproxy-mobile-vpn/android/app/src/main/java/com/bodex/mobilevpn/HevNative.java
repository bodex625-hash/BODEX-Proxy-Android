package com.bodex.mobilevpn;

import android.net.VpnService;

public final class HevNative {
    static { System.loadLibrary("hev-socks5-tunnel"); }
    private HevNative() {}
    public static native boolean TProxySetVpnService(VpnService service);
    public static native boolean TProxyStartService(String configPath, int tunFd);
    public static native boolean TProxyStopService();
    public static native boolean TProxyIsRunning();
    public static native long[] TProxyGetStats();
}
