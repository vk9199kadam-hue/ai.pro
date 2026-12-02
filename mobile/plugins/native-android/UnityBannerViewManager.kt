package com.aipro.viralshorts

import android.app.Activity
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.widget.FrameLayout
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.unity3d.services.banners.BannerErrorInfo
import com.unity3d.services.banners.BannerView
import com.unity3d.services.banners.UnityBannerSize

class UnityBannerViewManager : SimpleViewManager<FrameLayout>() {

    override fun getName(): String = "UnityBannerView"

    override fun createViewInstance(reactContext: ThemedReactContext): FrameLayout {
        val densityWidth = TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, 320f, reactContext.resources.displayMetrics
        ).toInt()
        val densityHeight = TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, 50f, reactContext.resources.displayMetrics
        ).toInt()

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

        UnityAdsModule.ensureInitialized(reactContext.reactApplicationContext) { ready ->
            if (!ready) return@ensureInitialized
            val activity: Activity = reactContext.currentActivity ?: return@ensureInitialized
            val banner = BannerView(activity, UnityAdsModule.BANNER_PLACEMENT, UnityBannerSize(320, 50))
            banner.listener = object : BannerView.IListener {
                override fun onBannerLoaded(view: BannerView) {
                    container.requestLayout()
                }

                override fun onBannerShown(view: BannerView) {}

                override fun onBannerFailedToLoad(view: BannerView, error: BannerErrorInfo) {
                    Log.w("UnityBanner", "Banner failed to load: ${error.errorMessage}")
                }

                override fun onBannerClick(view: BannerView) {}
                override fun onBannerLeftApplication(view: BannerView) {}
            }
            val params = FrameLayout.LayoutParams(densityWidth, densityHeight, Gravity.CENTER)
            container.removeAllViews()
            container.addView(banner, params)
            banner.load()
        }

        return container
    }
}

