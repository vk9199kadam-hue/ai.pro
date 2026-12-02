package com.aipro.viralshorts

import android.view.Gravity
import android.widget.FrameLayout
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.startapp.sdk.ads.banner.Banner

class StartIoBannerViewManager : SimpleViewManager<FrameLayout>() {

    override fun getName(): String = "StartIoBannerView"

    override fun createViewInstance(reactContext: ThemedReactContext): FrameLayout {
        StartIoAdsModule.ensureInitialized(reactContext.reactApplicationContext)
        val container = FrameLayout(reactContext)
        val banner = Banner(reactContext)
        val params = FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.CENTER
        )
        container.addView(banner, params)
        banner.loadAd()
        return container
    }
}

