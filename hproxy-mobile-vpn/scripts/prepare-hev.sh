#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DEST="$ROOT/hproxy-mobile-vpn/android/app/src/main/jni/hev-socks5-tunnel"
TMP="$(mktemp -d)"
HEV_COMMIT="74a76b9eca60f34b72f333f8664d353a0c9adf20"
trap 'rm -rf "$TMP"' EXIT

git clone --filter=blob:none https://github.com/heiher/hev-socks5-tunnel.git "$TMP/hev"
git -C "$TMP/hev" checkout "$HEV_COMMIT"
git -C "$TMP/hev" submodule update --init --recursive

python3 - "$TMP/hev" <<'PY'
from pathlib import Path
import sys

root = Path(sys.argv[1])

p = root / "src/hev-socks5-tunnel.c"
s = p.read_text()
needle = """        if (fport == port && faddr == ip_2_ip4 (addr)->addr) {
            udp_recv (pcb, dns_recv_handler, dns);
            return;
        }
    }

    /* As for TCP, the session can't be destroyed here. */
"""
replacement = """        if (fport == port && faddr == ip_2_ip4 (addr)->addr) {
            udp_recv (pcb, dns_recv_handler, dns);
            return;
        }
    }

    /* BODEX TCP-only policy: mapped DNS is local; all other UDP is dropped. */
    udp_recv (pcb, udp_drop_handler, NULL);
    return;

    /* As for TCP, the session can't be destroyed here. */
"""
if needle not in s:
    raise SystemExit("Hev UDP insertion point not found; refusing an unverified patch")
p.write_text(s.replace(needle, replacement, 1))

p = root / "third-part/hev-task-system/src/lib/io/socket/hev-task-io-socket.c"
s = p.read_text()
needle = """#include "lib/misc/hev-compiler.h"

EXPORT_SYMBOL int
"""
replacement = """#include "lib/misc/hev-compiler.h"

#ifdef __ANDROID__
extern int bodex_protect_socket (int fd);
#endif

EXPORT_SYMBOL int
"""
if needle not in s:
    raise SystemExit("Hev socket include insertion point not found")
s = s.replace(needle, replacement, 1)

needle = """    fd = socket (domain, type, protocol);

#ifndef SOCK_NONBLOCK
"""
replacement = """    fd = socket (domain, type, protocol);

#ifdef __ANDROID__
    if (fd >= 0 && (domain == AF_INET || domain == AF_INET6) &&
        bodex_protect_socket (fd) < 0) {
        hev_task_io_close (fd);
        errno = EACCES;
        return -2;
    }
#endif

#ifndef SOCK_NONBLOCK
"""
if needle not in s:
    raise SystemExit("Hev socket creation insertion point not found")
p.write_text(s.replace(needle, replacement, 1))

p = root / "src/hev-jni.c"
s = p.read_text()
needle = """static pthread_mutex_t mutex;
static pthread_key_t current_jni_env;
"""
replacement = """static pthread_mutex_t mutex;
static pthread_key_t current_jni_env;

static jobject bodex_vpn_service;
static jmethodID bodex_protect_method;
static pthread_mutex_t bodex_protect_mutex = PTHREAD_MUTEX_INITIALIZER;
"""
if needle not in s:
    raise SystemExit("Hev JNI globals insertion point not found")
s = s.replace(needle, replacement, 1)

needle = """static jlongArray native_get_stats (JNIEnv *env, jobject thiz);

static JNINativeMethod native_methods[] = {
"""
replacement = """static jlongArray native_get_stats (JNIEnv *env, jobject thiz);
static jboolean native_set_vpn_service (JNIEnv *env, jclass klass,
                                        jobject service);

static JNINativeMethod native_methods[] = {
    { "TProxySetVpnService", "(Landroid/net/VpnService;)Z",
      (void *)native_set_vpn_service },
"""
if needle not in s:
    raise SystemExit("Hev JNI method table insertion point not found")
s = s.replace(needle, replacement, 1)

needle = """static void *
thread_handler (void *data)
"""
replacement = """static jboolean
native_set_vpn_service (JNIEnv *env, jclass klass, jobject service)
{
    jobject global_service = service ? (*env)->NewGlobalRef (env, service) : NULL;
    jclass service_class = NULL;
    jmethodID protect_method = NULL;

    if (service && !global_service)
        return JNI_FALSE;

    if (service) {
        service_class = (*env)->GetObjectClass (env, service);
        if (!service_class) {
            (*env)->DeleteGlobalRef (env, global_service);
            return JNI_FALSE;
        }
        protect_method = (*env)->GetMethodID (env, service_class, "protect", "(I)Z");
        (*env)->DeleteLocalRef (env, service_class);
        if (!protect_method) {
            (*env)->DeleteGlobalRef (env, global_service);
            return JNI_FALSE;
        }
    }

    pthread_mutex_lock (&bodex_protect_mutex);
    if (bodex_vpn_service)
        (*env)->DeleteGlobalRef (env, bodex_vpn_service);
    bodex_vpn_service = global_service;
    bodex_protect_method = protect_method;
    pthread_mutex_unlock (&bodex_protect_mutex);

    return JNI_TRUE;
}

int
bodex_protect_socket (int fd)
{
    JNIEnv *env = NULL;
    jobject service = NULL;
    jmethodID method = NULL;
    jboolean protected;
    int attached = 0;
    jint status;

    if (!java_vm)
        return -1;

    status = (*java_vm)->GetEnv (java_vm, (void **)&env, JNI_VERSION_1_4);
    if (status == JNI_EDETACHED) {
        if ((*java_vm)->AttachCurrentThread (java_vm, &env, NULL) != JNI_OK)
            return -1;
        attached = 1;
    } else if (status != JNI_OK) {
        return -1;
    }

    pthread_mutex_lock (&bodex_protect_mutex);
    if (bodex_vpn_service)
        service = (*env)->NewLocalRef (env, bodex_vpn_service);
    method = bodex_protect_method;
    pthread_mutex_unlock (&bodex_protect_mutex);

    if (!service || !method) {
        if (service)
            (*env)->DeleteLocalRef (env, service);
        if (attached)
            (*java_vm)->DetachCurrentThread (java_vm);
        return -1;
    }

    protected = (*env)->CallBooleanMethod (env, service, method, fd);
    if ((*env)->ExceptionCheck (env)) {
        (*env)->ExceptionClear (env);
        protected = JNI_FALSE;
    }
    (*env)->DeleteLocalRef (env, service);

    if (attached)
        (*java_vm)->DetachCurrentThread (java_vm);

    return protected == JNI_TRUE ? 0 : -1;
}

static void *
thread_handler (void *data)
"""
if needle not in s:
    raise SystemExit("Hev JNI callback insertion point not found")
p.write_text(s.replace(needle, replacement, 1))
PY

rm -rf "$DEST"
mkdir -p "$(dirname "$DEST")"
cp -a "$TMP/hev" "$DEST"
rm -rf "$DEST/.git" "$DEST/third-part/hev-task-system/.git" "$DEST/third-part/yaml/.git" "$DEST/third-part/lwip/.git" "$DEST/src/core/.git"

echo "Prepared Hev $HEV_COMMIT with BODEX TCP-only UDP-drop and Android VpnService socket protection."
