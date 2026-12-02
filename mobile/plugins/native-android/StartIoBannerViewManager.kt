package com.aipro.viralshorts

import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.startapp.sdk.ads.banner.Banner
import com.startapp.sdk.ads.banner.BannerListener

class StartIoBannerViewManager : SimpleViewManager<FrameLayout>() {

    override fun getName(): String = "StartIoBannerView"

    override fun createViewInstance(reactContext: ThemedReactContext): FrameLayout {
        StartIoAdsModule.ensureInitialized(reactContext.reactApplicationContext)
        val container = object : FrameLayout(reactContext) {
            override fun requestLayout() {
                super.requestLayout()
                post(measureAndLayout)
            }

            private val measureAndLayout = Runnable {
                measure(
                    MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
                    MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY)
                )
                layout(left, top, right, bottom)
            }
        }

        val banner = Banner(reactContext, object : BannerListener {
            override fun onReceiveAd(bannerView: View?) {
                container.requestLayout()
            }

            override fun onFailedToReceiveAd(bannerView: View?) {}
            override fun onImpression(bannerView: View?) {}
            override fun onClick(bannerView: View?) {}
        })

        val params = FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT,
            Gravity.CENTER
        )
        container.addView(banner, params)
        banner.loadAd()
        return container
    }
}
