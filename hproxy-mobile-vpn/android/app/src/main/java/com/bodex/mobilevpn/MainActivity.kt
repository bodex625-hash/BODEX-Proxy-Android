package com.bodex.mobilevpn

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.net.VpnService
import android.os.Bundle
import android.view.Gravity
import android.widget.*
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.util.UUID
import java.util.concurrent.Executors

class MainActivity : Activity() {
    private val io = Executors.newSingleThreadExecutor()
    private lateinit var root: LinearLayout
    private lateinit var statusView: TextView
    private var token: String? = null
    private var pending: ProxyLine? = null
    private var emailField: EditText? = null
    private var passField: EditText? = null
    private data class ProxyLine(val host: String, val port: Int, val user: String, val pass: String)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.rgb(8,8,10)
        window.navigationBarColor = Color.rgb(8,8,10)
        val scroll = ScrollView(this)
        root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(26), dp(20), dp(30))
            setBackgroundColor(Color.rgb(8,8,10))
        }
        scroll.addView(root)
        setContentView(scroll)
        root.addView(label("BODEX", 32f, GOLD, true))
        root.addView(label("MOBILE VPN • HPROXY • TCP ONLY", 12f, Color.WHITE))
        statusView = label("جارٍ بدء التطبيق...", 14f, GOLD)
        statusView.setPadding(dp(10), dp(12), dp(10), dp(12))
        statusView.setBackgroundColor(Color.rgb(28,25,19))
        root.addView(statusView, lp())
        token = SessionVault.read(this)
        if (token == null) showAuth() else loadAccount()
    }

    private fun showAuth() {
        clearBody()
        root.addView(label("حساب BODEX", 20f, GOLD))
        val email = edit("البريد الإلكتروني").apply { inputType = 33 }
        val password = edit("كلمة المرور — 10 أحرف على الأقل").apply { inputType = 129 }
        emailField = email
        passField = password
        root.addView(email, lp())
        root.addView(password, lp())
        addButton("تسجيل الدخول") { authenticate(false) }
        addButton("إنشاء حساب جديد", false) { authenticate(true) }
        status(if (BodexApi.BASE_URL.contains("YOUR-WORKER")) "عنوان Worker غير مضبوط في إعداد البناء" else "أدخل بيانات حسابك")
    }

    private fun authenticate(register: Boolean) {
        val email = emailField?.text.toString().trim()
        val password = passField?.text.toString()
        if (email.isBlank() || password.isBlank()) { status("أدخل البريد وكلمة المرور"); return }
        api(if (register) "إنشاء الحساب..." else "تسجيل الدخول...") {
            val result = BodexApi.call(if (register) "/v1/auth/register" else "/v1/auth/login",
                "POST", body = JSONObject().put("email", email).put("password", password))
            val newToken = result.getString("token")
            runOnUiThread {
                token = newToken
                SessionVault.save(this, newToken)
                loadAccount()
            }
        }
    }

    private fun loadAccount() {
        val t = token ?: return
        api("تهيئة حساب العميل لدى HProxy...") {
            val account = BodexApi.call("/v1/account", token = t)
            runOnUiThread { showDashboard(account) }
        }
    }

    private fun showDashboard(account: JSONObject) {
        clearBody()
        val email = account.optJSONObject("user")?.optString("email") ?: ""
        root.addView(label("مرحباً " + email, 16f, Color.WHITE))
        root.addView(label("شراء الباقات يتم من رصيد BODEX لدى HProxy", 14f, GOLD))
        addButton("شراء باقة HProxy Mobile") { loadProducts() }
        addButton("محفظة BODEX وشحن الرصيد") { loadWallet() }
        addButton("اشتراكاتي واستهلاك GB") { loadPlans() }
        addButton("تسجيل الخروج", false) {
            SessionVault.clear(this); token = null; showAuth()
        }
        loadProducts()
    }

    private fun loadProducts() {
        val t = token ?: return
        api("تحميل الباقات المتاحة...") {
            val result = BodexApi.call("/v1/store/products", token = t)
            runOnUiThread { showProducts(result.optJSONArray("products") ?: JSONArray()) }
        }
    }

    private fun showProducts(products: JSONArray) {
        clearBody()
        root.addView(label("اختر باقة الإنترنت", 20f, GOLD))
        if (products.length() == 0) {
            root.addView(label("لا توجد خطط Mobile متاحة في حساب المزود حالياً.", 14f, Color.LTGRAY))
            addButton("إعادة المحاولة") { loadProducts() }
            return
        }
        for (i in 0 until products.length()) {
            val p = products.optJSONObject(i) ?: continue
            val id = p.optString("id")
            val card = card()
            card.addView(label(p.optString("name", id), 16f, GOLD))
            card.addView(label("Mobile GB • " + id, 12f, Color.LTGRAY))
            val qty = edit("كمية GB")
            qty.setText(p.optInt("minQuantity", 1).toString())
            qty.inputType = 2
            card.addView(qty, lp())
            val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            val quote = button("السعر", false) {}
            val buy = button("شراء", true) {}
            row.addView(quote, LinearLayout.LayoutParams(0, dp(46), 1f))
            row.addView(buy, LinearLayout.LayoutParams(0, dp(46), 1f))
            card.addView(row)
            card.addView(button("دفع مباشر لهذه الباقة", false) { requestDirectPurchase(id, qty.text.toString().toIntOrNull() ?: 0) }, lp())
            quote.setOnClickListener {
                val n = qty.text.toString().toIntOrNull() ?: 0
                if (n < 1) { status("أدخل كمية صحيحة"); return@setOnClickListener }
                api("حساب السعر من HProxy...") {
                    val q = BodexApi.call("/v1/store/quote?productId=" + id + "&quantity=" + n, token = token)
                    val price = q.optJSONObject("quote")?.optInt("amountCents", -1) ?: -1
                    runOnUiThread { status(if (price >= 0) "السعر: $" + String.format("%.2f", price / 100.0) else "تعذر قراءة السعر") }
                }
            }
            buy.setOnClickListener {
                val n = qty.text.toString().toIntOrNull() ?: 0
                if (n < 1) { status("أدخل كمية صحيحة"); return@setOnClickListener }
                buyPackage(id, n)
            }
            root.addView(card, lp())
        }
        addButton("محفظة BODEX") { loadWallet() }
        addButton("عرض اشتراكاتي") { loadPlans() }
    }

    private fun loadWallet() {
        val t = token ?: return
        api("تحميل محفظة BODEX...") {
            val result = BodexApi.call("/v1/wallet", token = t)
            runOnUiThread {
                clearBody()
                root.addView(label("محفظة BODEX", 20f, GOLD))
                val cents = result.optLong("balanceCents", 0L)
                root.addView(label("الرصيد المتاح: $" + String.format("%.2f", cents / 100.0), 22f, Color.WHITE, true))
                root.addView(label("كل شحن يحتاج مراجعة وتأكيد BODEX قبل إضافة الرصيد.", 13f, Color.LTGRAY))
                addButton("طلب شحن رصيد") { showTopupDialog() }
                val tx = result.optJSONArray("transactions") ?: JSONArray()
                for (i in 0 until tx.length()) {
                    val item = tx.optJSONObject(i) ?: continue
                    val amount = item.optLong("amount_cents", 0L)
                    val sign = if (amount >= 0) "+" else ""
                    root.addView(label(sign + "$" + String.format("%.2f", amount / 100.0) +
                        " • " + item.optString("kind") + " • " + item.optString("source"), 13f, Color.WHITE))
                }
                addButton("العودة للمتجر", false) { loadProducts() }
            }
        }
    }

    private fun showTopupDialog() {
        val amount = EditText(this).apply {
            hint = "المبلغ بالدولار (مثلاً 10)"
            inputType = 8194
            setTextColor(Color.WHITE)
        }
        android.app.AlertDialog.Builder(this)
            .setTitle("شحن محفظة BODEX")
            .setView(amount)
            .setItems(arrayOf("Sham Cash", "NOWPayments — مراجعة يدوية")) { _, which ->
                val value = amount.text.toString().trim().toDoubleOrNull()
                if (value == null || value < 1.0 || value > 1000000.0) {
                    status("أدخل مبلغاً صحيحاً لا يقل عن دولار واحد")
                    return@setItems
                }
                val cents = (value * 100).toLong()
                val provider = if (which == 0) "sham_cash" else "nowpayments"
                api("إنشاء طلب شحن...") {
                    val body = JSONObject().put("purpose", "topup").put("provider", provider).put("amountCents", cents)
                    val result = BodexApi.call("/v1/payments/intents", "POST", token, body)
                    val intent = result.optJSONObject("intent")
                    runOnUiThread {
                        status("تم إنشاء طلب الشحن " + intent?.optString("id") +
                            ". أرسل المبلغ عبر " + (if (which == 0) "Sham Cash" else "NOWPayments") +
                            " ثم أرسل رقم العملية إلى BODEX. الرصيد يضاف بعد التأكيد.")
                    }
                }
            }
            .setNegativeButton("إلغاء", null)
            .show()
    }

    private fun requestDirectPurchase(productId: String, quantity: Int) {
        if (quantity < 1) { status("أدخل كمية GB صحيحة"); return }
        android.app.AlertDialog.Builder(this)
            .setTitle("طريقة الدفع المباشر")
            .setItems(arrayOf("Sham Cash", "NOWPayments — مراجعة يدوية")) { _, which ->
                val provider = if (which == 0) "sham_cash" else "nowpayments"
                api("حساب سعر الباقة وإنشاء طلب الدفع...") {
                    val body = JSONObject().put("purpose", "purchase").put("provider", provider)
                        .put("productId", productId).put("quantity", quantity)
                    val result = BodexApi.call("/v1/payments/intents", "POST", token, body)
                    val intent = result.optJSONObject("intent")
                    runOnUiThread {
                        status("طلب الدفع " + intent?.optString("id") + " • السعر $" +
                            String.format("%.2f", (intent?.optLong("amountCents") ?: 0L) / 100.0) +
                            ". أرسل المبلغ وأرسل رقم العملية إلى BODEX. تُنفذ الباقة بعد التحقق.")
                    }
                }
            }
            .setNegativeButton("إلغاء", null)
            .show()
    }

    private fun buyPackage(productId: String, quantity: Int) {
        val body = JSONObject().put("productId", productId).put("quantity", quantity)
            .put("method", "wallet").put("requestId", "bdx_" + UUID.randomUUID().toString().replace("-", ""))
        api("إنشاء طلب الشراء...") {
            try {
                val result = BodexApi.call("/v1/store/orders", "POST", token, body)
                val order = result.optJSONObject("order") ?: result
                runOnUiThread {
                    status("تم الشراء من رصيد BODEX. الحالة: " + order.optString("status", "قيد المعالجة"))
                    loadPlans()
                }
            } catch (e: ApiException) {
                val pay = e.paymentUrl()
                if (pay != null) runOnUiThread { startActivity(Intent(Intent.ACTION_VIEW, android.net.Uri.parse(pay))) }
                throw e
            }
        }
    }

    private fun loadPlans() {
        val t = token ?: return
        api("تحميل اشتراكاتك...") {
            val result = BodexApi.call("/v1/plans", token = t)
            val planValue = result.opt("plans")
            val plans = when (planValue) {
                is JSONArray -> planValue
                is JSONObject -> planValue.optJSONArray("plans") ?: planValue.optJSONArray("data") ?: JSONArray()
                else -> JSONArray()
            }
            runOnUiThread { showPlans(plans) }
        }
    }

    private fun showPlans(plans: JSONArray) {
        clearBody()
        root.addView(label("اشتراكاتي", 20f, GOLD))
        if (plans.length() == 0) root.addView(label("لا توجد خطط بعد. اشترِ باقة أولاً.", 14f, Color.LTGRAY))
        for (i in 0 until plans.length()) {
            val p = plans.optJSONObject(i) ?: continue
            val id = p.optString("id")
            val remaining = p.optDouble("dataGbRemaining", -1.0)
            val total = p.optDouble("dataGbTotal", -1.0)
            val card = card()
            card.addView(label("الخطة " + id, 14f, GOLD))
            card.addView(label("الحالة: " + p.optString("status") + " • المتبقي: " +
                (if (remaining >= 0) String.format("%.2f", remaining) else "—") + " / " +
                (if (total >= 0) String.format("%.2f", total) else "—") + " GB", 13f, Color.WHITE))
            val country = edit("الدولة مثل US")
            country.setText("US")
            val sticky = edit("مدة الثبات بالدقائق — اتركه فارغاً للتغيير")
            sticky.inputType = 2
            card.addView(country, lp())
            card.addView(sticky, lp())
            card.addView(button("توليد خط SOCKS5", true) {
                val cc = country.text.toString().trim().uppercase()
                val mins = sticky.text.toString().toIntOrNull()
                if (!cc.matches(Regex("[A-Z]{2}"))) { status("رمز الدولة يجب أن يكون حرفين"); return@button }
                if (mins != null && mins !in 3..1440) { status("مدة IP الثابت يجب أن تكون بين 3 و1440 دقيقة"); return@button }
                val body = JSONObject().put("country", cc)
                if (mins != null) body.put("stickyMinutes", mins)
                api("توليد خط SOCKS5...") {
                    val generated = BodexApi.call("/v1/plans/" + id + "/generate", "POST", token, body)
                    val line = findLine(generated)
                    runOnUiThread {
                        if (line == null) status("لم أتعرف على صيغة الخط التي أعادها HProxy")
                        else {
                            pending = line
                            status("تم توليد خط SOCKS5. جهّز الاتصال.")
                            card.addView(button("اتصال VPN", true) { connect(line) })
                            card.addView(button("نسخ بيانات البروكسي", false) {
                                val cm = getSystemService(CLIPBOARD_SERVICE) as android.content.ClipboardManager
                                cm.setPrimaryClip(android.content.ClipData.newPlainText("SOCKS5",
                                    line.host + ":" + line.port + ":" + line.user + ":" + line.pass))
                                status("تم نسخ بيانات الخط")
                            })
                        }
                    }
                }
            })
            root.addView(card, lp())
        }
        addButton("العودة إلى المتجر", false) { loadProducts() }
    }

    private fun findLine(value: Any?): ProxyLine? {
        if (value is String) {
            val a = value.trim().split(":")
            if (a.size == 4) {
                val port = a[1].toIntOrNull()
                if (port != null && port in 1..65535) return ProxyLine(a[0], port, a[2], a[3])
            }
        } else if (value is JSONObject) {
            val keys = value.keys()
            while (keys.hasNext()) findLine(value.opt(keys.next()))?.let { return it }
        } else if (value is JSONArray) {
            for (i in 0 until value.length()) findLine(value.opt(i))?.let { return it }
        }
        return null
    }

    private fun connect(line: ProxyLine) {
        api("تجهيز اتصال SOCKS5...") {
            val resolved = BodexApi.call("/v1/proxy/resolve?host=" + URLEncoder.encode(line.host, "UTF-8"), token = token)
            val ip = resolved.optJSONArray("addresses")?.optString(0).orEmpty()
            if (ip.isBlank()) throw IllegalStateException("لم أستطع حل عنوان خادم البروكسي")
            val ready = line.copy(host = ip)
            runOnUiThread {
                pending = ready
                val permission = VpnService.prepare(this)
                if (permission != null) startActivityForResult(permission, VPN_REQUEST) else startVpn(ready)
            }
        }
    }

    @Deprecated("Kept for Android 10 compatibility")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == VPN_REQUEST && resultCode == RESULT_OK) pending?.let { startVpn(it) }
        else if (requestCode == VPN_REQUEST) status("لم يتم منح إذن VPN")
    }

    private fun startVpn(line: ProxyLine) {
        val intent = Intent(this, BodexVpnService::class.java).apply {
            action = BodexVpnService.ACTION_CONNECT
            putExtra(BodexVpnService.EXTRA_HOST, line.host)
            putExtra(BodexVpnService.EXTRA_PORT, line.port)
            putExtra(BodexVpnService.EXTRA_USERNAME, line.user)
            putExtra(BodexVpnService.EXTRA_PASSWORD, line.pass)
        }
        startForegroundService(intent)
        status("تم إرسال أمر تشغيل نفق VPN — TCP فقط")
        addButton("قطع الاتصال", false) {
            startService(Intent(this, BodexVpnService::class.java).setAction(BodexVpnService.ACTION_DISCONNECT))
            status("تم طلب قطع الاتصال")
        }
    }

    private fun api(message: String, action: () -> Unit) {
        status(message)
        io.execute {
            try { action() }
            catch (e: Exception) { runOnUiThread { status(e.message ?: "خطأ غير معروف") } }
        }
    }

    private fun clearBody() {
        if (root.childCount > 3) root.removeViews(3, root.childCount - 3)
    }
    private fun status(s: String) { if (::statusView.isInitialized) statusView.text = s }
    private fun label(s: String, size: Float, color: Int, bold: Boolean = false) = TextView(this).apply {
        text = s; textSize = size; setTextColor(color); gravity = Gravity.CENTER
        if (bold) typeface = Typeface.create("sans-serif-black", Typeface.BOLD)
        setPadding(0, dp(7), 0, dp(7))
    }
    private fun edit(h: String) = EditText(this).apply {
        hint = h; setHintTextColor(Color.GRAY); setTextColor(Color.WHITE)
        setBackgroundColor(Color.rgb(35,35,39)); textSize = 14f
    }
    private fun button(s: String, primary: Boolean, click: () -> Unit) = Button(this).apply {
        text = s; isAllCaps = false
        setTextColor(if (primary) Color.BLACK else GOLD)
        setBackgroundColor(if (primary) GOLD else Color.rgb(42,39,31))
        setOnClickListener { click() }
    }
    private fun addButton(s: String, primary: Boolean = true, click: () -> Unit) {
        root.addView(button(s, primary, click), lp())
    }
    private fun card() = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(13), dp(12), dp(13), dp(12))
        setBackgroundColor(Color.rgb(24,24,27))
    }
    private fun dp(n: Int) = (n * resources.displayMetrics.density).toInt()
    private fun lp() = LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(10) }

    override fun onDestroy() { io.shutdown(); super.onDestroy() }

    companion object {
        private const val VPN_REQUEST = 7204
        private val GOLD = Color.rgb(220,178,82)
    }
}
