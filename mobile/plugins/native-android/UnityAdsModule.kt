package com.aipro.viralshorts

import android.app.Activity
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.unity3d.ads.IUnityAdsInitializationListener
import com.unity3d.ads.IUnityAdsLoadListener
import com.unity3d.ads.IUnityAdsShowListener
import com.unity3d.ads.UnityAds
import com.unity3d.ads.UnityAdsShowOptions

class UnityAdsModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        private const val TAG = "UnityAdsModule"
        const val GAME_ID = "800484506"
        const val REWARDED_PLACEMENT = "BP_Rewarded_Android"
        const val INTERSTITIAL_PLACEMENT = "BP_Interstitial_Android"
        const val BANNER_PLACEMENT = "BP_Banner_Android"
        private const val TEST_MODE = false

        private val mainHandler = Handler(Looper.getMainLooper())
        private val pendingCallbacks = mutableListOf<(Boolean) -> Unit>()
        private var initializing = false
        private var interstitialReady = false
        private var interstitialLoading = false
        private var rewardedReady = false
        private var rewardedLoading = false

        fun preloadInterstitial() {
            if (!UnityAds.isInitialized || interstitialReady || interstitialLoading) return
            interstitialLoading = true
            UnityAds.load(INTERSTITIAL_PLACEMENT, object : IUnityAdsLoadListener {
                override fun onUnityAdsAdLoaded(placementId: String) {
                    interstitialLoading = false
                    interstitialReady = true
                    Log.i(TAG, "Interstitial preloaded: $placementId")
                }

                override fun onUnityAdsFailedToLoad(
                    placementId: String,
                    error: UnityAds.UnityAdsLoadError,
                    message: String
                ) {
                    interstitialLoading = false
                    interstitialReady = false
                    Log.w(TAG, "Interstitial preload failed: $error - $message")
                }
            })
        }

        fun preloadRewarded() {
            if (!UnityAds.isInitialized || rewardedReady || rewardedLoading) return
            rewardedLoading = true
            UnityAds.load(REWARDED_PLACEMENT, object : IUnityAdsLoadListener {
                override fun onUnityAdsAdLoaded(placementId: String) {
                    rewardedLoading = false
                    rewardedReady = true
                    Log.i(TAG, "Rewarded preloaded: $placementId")
                }

                override fun onUnityAdsFailedToLoad(
                    placementId: String,
                    error: UnityAds.UnityAdsLoadError,
                    message: String
                ) {
                    rewardedLoading = false
                    rewardedReady = false
                    Log.w(TAG, "Rewarded preload failed: $error - $message")
                }
            })
        }

        fun ensureInitialized(reactContext: ReactApplicationContext, onReady: (Boolean) -> Unit) {
            mainHandler.post {
                if (UnityAds.isInitialized) {
                    onReady(true)
                    return@post
                }
                pendingCallbacks.add(onReady)
                if (initializing) return@post
                initializing = true

                UnityAds.initialize(
                    reactContext.applicationContext,
                    GAME_ID,
                    TEST_MODE,
                    object : IUnityAdsInitializationListener {
                        override fun onInitializationComplete() {
                            mainHandler.post {
                                initializing = false
                                Log.i(TAG, "Unity Ads initialized (Game ID $GAME_ID)")
                                preloadInterstitial()
                                preloadRewarded()
                                val cbs = pendingCallbacks.toList()
                                pendingCallbacks.clear()
                                cbs.forEach { it(true) }
                            }
                        }

                        override fun onInitializationFailed(
                            error: UnityAds.UnityAdsInitializationError,
                            message: String
                        ) {
                            mainHandler.post {
                                initializing = false
                                Log.e(TAG, "Unity Ads init failed: $error - $message")
                                val cbs = pendingCallbacks.toList()
                                pendingCallbacks.clear()
                                cbs.forEach { it(false) }
                            }
                        }
                    }
                )
            }
        }
    }

    override fun getName(): String = "UnityAdsModule"

    @ReactMethod
    fun showInterstitial(promise: Promise) {
        ensureInitialized(reactContext) { ready ->
            val activity: Activity? = reactContext.currentActivity
            if (!ready || activity == null) {
                promise.resolve(true)
                return@ensureInitialized
            }

            var settled = false
            fun resolveOnce() {
                if (!settled) {
                    settled = true
                    promise.resolve(true)
                }
            }

            fun showLoadedInterstitial() {
                interstitialReady = false
                mainHandler.post {
                    UnityAds.show(
                        activity,
                        INTERSTITIAL_PLACEMENT,
                        UnityAdsShowOptions(),
                        object : IUnityAdsShowListener {
                            override fun onUnityAdsShowStart(p0: String) {}
                            override fun onUnityAdsShowClick(p0: String) {}
                            override fun onUnityAdsShowComplete(
                                p0: String,
                                state: UnityAds.UnityAdsShowCompletionState
                            ) {
                                preloadInterstitial()
                                resolveOnce()
                            }

                            override fun onUnityAdsShowFailure(
                                p0: String,
                                error: UnityAds.UnityAdsShowError,
                                message: String
                            ) {
                                Log.w(TAG, "Interstitial show failed: $error - $message")
                                preloadInterstitial()
                                resolveOnce()
                            }
                        }
                    )
                }
            }

            if (interstitialReady) {
                showLoadedInterstitial()
                return@ensureInitialized
            }

            UnityAds.load(INTERSTITIAL_PLACEMENT, object : IUnityAdsLoadListener {
                override fun onUnityAdsAdLoaded(placementId: String) {
                    interstitialReady = true
                    showLoadedInterstitial()
                }

                override fun onUnityAdsFailedToLoad(
                    placementId: String,
                    error: UnityAds.UnityAdsLoadError,
                    message: String
                ) {
                    Log.w(TAG, "Interstitial load failed: $error - $message")
                    resolveOnce()
                }
            })
        }
    }

    @ReactMethod
    fun showRewardedVideo(promise: Promise) {
        ensureInitialized(reactContext) { ready ->
            val activity: Activity? = reactContext.currentActivity
            if (!ready || activity == null) {
                promise.reject("AD_INIT_FAILED", "Unity Ads is still initializing. Please try again.")
                return@ensureInitialized
            }

            var settled = false

            UnityAds.load(REWARDED_PLACEMENT, object : IUnityAdsLoadListener {
                override fun onUnityAdsAdLoaded(placementId: String) {
                    mainHandler.post {
                        UnityAds.show(
                            activity,
                            placementId,
                            UnityAdsShowOptions(),
                            object : IUnityAdsShowListener {
                                override fun onUnityAdsShowStart(p0: String) {}
                                override fun onUnityAdsShowClick(p0: String) {}
                                override fun onUnityAdsShowComplete(
                                    p0: String,
                                    state: UnityAds.UnityAdsShowCompletionState
                                ) {
                                    if (!settled) {
                                        settled = true
                                        if (state == UnityAds.UnityAdsShowCompletionState.COMPLETED) {
                                            promise.resolve(true)
                                        } else {
                                            promise.reject(
                                                "AD_SKIPPED",
                                                "Watch the full video ad to earn +2 credits."
                                            )
                                        }
                                    }
                                }

                                override fun onUnityAdsShowFailure(
                                    p0: String,
                                    error: UnityAds.UnityAdsShowError,
                                    message: String
                                ) {
                                    if (!settled) {
                                        settled = true
                                        promise.reject("AD_SHOW_FAILED", message)
                                    }
                                }
                            }
                        )
                    }
                }

                override fun onUnityAdsFailedToLoad(
                    placementId: String,
                    error: UnityAds.UnityAdsLoadError,
                    message: String
                ) {
                    if (!settled) {
                        settled = true
                        promise.reject("AD_LOAD_FAILED", message.ifEmpty { "No rewarded video available right now." })
                    }
                }
            })
        }
    }
}

