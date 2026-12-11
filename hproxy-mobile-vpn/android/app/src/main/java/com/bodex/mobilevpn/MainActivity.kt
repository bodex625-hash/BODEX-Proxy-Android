package com.bodex.mobilevpn

import android.app.Activity
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

class MainActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.rgb(8, 8, 10)
        window.navigationBarColor = Color.rgb(8, 8, 10)
        window.decorView.systemUiVisibility = 0

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(24), dp(42), dp(24), dp(24))
            setBackgroundColor(Color.rgb(8, 8, 10))
        }

        val brand = TextView(this).apply {
            text = "BODEX"
            textSize = 34f
            setTextColor(Color.rgb(220, 178, 82))
            typeface = Typeface.create("sans-serif-black", Typeface.BOLD)
            gravity = Gravity.CENTER
        }
        root.addView(brand, matchWrap())

        val title = TextView(this).apply {
            text = "MOBILE VPN"
            textSize = 15f
            letterSpacing = 0.24f
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
        }
        root.addView(title, matchWrap())

        val status = TextView(this).apply {
            text = "مرحلة تجهيز الاتصال"
            textSize = 20f
            setTextColor(Color.rgb(220, 178, 82))
            gravity = Gravity.CENTER
            setPadding(0, dp(40), 0, dp(12))
        }
        root.addView(status, matchWrap())

        val details = TextView(this).apply {
            text = "المزوّد: HProxy Mobile\nالبروتوكول: SOCKS5\nالنقل: TCP فقط\nUDP: محظور داخل النفق\nالنظام: Android 10 وما فوق\n\nلن نسمح بمرور UDP خارج النفق. محرك VPN الأصلي واختبارات منع التسريب لم تكتمل بعد، لذلك الاتصال معطّل حالياً."
            textSize = 15f
            setTextColor(Color.rgb(205, 205, 210))
            gravity = Gravity.CENTER
            setLineSpacing(dp(5).toFloat(), 1f)
            setPadding(dp(8), dp(16), dp(8), dp(24))
        }
        root.addView(details, matchWrap())

        val connect = Button(this).apply {
            text = "الاتصال — قيد التجهيز"
            isEnabled = false
            alpha = 0.65f
        }
        root.addView(connect, LinearLayout.LayoutParams(-1, dp(52)))

        val footer = TextView(this).apply {
            text = "BODEX • HProxy only • TCP only"
            textSize = 12f
            setTextColor(Color.rgb(130, 130, 135))
            gravity = Gravity.CENTER
            setPadding(0, dp(28), 0, 0)
        }
        root.addView(footer, matchWrap())
        setContentView(root)
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
    private fun matchWrap() = LinearLayout.LayoutParams(-1, -2)
}
