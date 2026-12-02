package com.aipro.viralshorts

import android.os.Handler
import android.os.Looper
import android.util.Log
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.startapp.sdk.adsbase.Ad
import com.startapp.sdk.adsbase.StartAppAd
import com.startapp.sdk.adsbase.StartAppSDK
import com.startapp.sdk.adsbase.adlisteners.AdDisplayListener
import com.startapp.sdk.adsbase.adlisteners.AdEventListener

class StartIoAdsModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        private const val TAG = "StartIoAds"
        const val APP_ID = "211333652"
        @Volatile
        private var sdkInitialized = false

        fun ensureInitialized(reactContext: ReactApplicationContext) {
            if (!sdkInitialized) {
                StartAppSDK.init(reactContext.applicationContext, APP_ID, false)
                StartAppAd.disableSplash()
                sdkInitialized = true
                Log.i(TAG, "Start.io SDK initialized with App ID $APP_ID")
            }
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())

    override fun getName(): String = "StartIoAdsModule"

    @ReactMethod
    fun showInterstitial(promise: Promise) {
        mainHandler.post {
            try {
                ensureInitialized(reactContext)
                val host = reactContext.currentActivity ?: reactContext.applicationContext
                val ad = StartAppAd(host)
                var settled = false

                fun resolveOnce() {
                    if (!settled) {
                        settled = true
                        promise.resolve(true)
                    }
                }

                ad.loadAd(object : AdEventListener {
                    override fun onReceiveAd(receivedAd: Ad) {
                        ad.showAd(object : AdDisplayListener {
                            override fun adDisplayed(a: Ad?) {}
                            override fun adClicked(a: Ad?) {}
                            override fun adHidden(a: Ad?) {
                                resolveOnce()
                            }
                            override fun adNotDisplayed(a: Ad?) {
                                resolveOnce()
                            }
                        })
                    }

                    override fun onFailedToReceiveAd(failedAd: Ad?) {
                        Log.w(TAG, "Interstitial failed to load: ${failedAd?.errorMessage}")
                        resolveOnce()
                    }
                })
            } catch (e: Exception) {
                Log.e(TAG, "Interstitial error: ${e.message}", e)
                promise.resolve(true)
            }
        }
    }

    @ReactMethod
    fun showRewardedVideo(promise: Promise) {
        mainHandler.post {
            try {
                ensureInitialized(reactContext)
                val host = reactContext.currentActivity ?: reactContext.applicationContext
                val ad = StartAppAd(host)
                var rewardEarned = false
                var settled = false

                ad.setVideoListener {
                    rewardEarned = true
                }

                ad.loadAd(StartAppAd.AdMode.REWARDED_VIDEO, object : AdEventListener {
                    override fun onReceiveAd(receivedAd: Ad) {
                        ad.showAd(object : AdDisplayListener {
                            override fun adDisplayed(a: Ad?) {}
                            override fun adClicked(a: Ad?) {}
                            override fun adHidden(a: Ad?) {
                                if (!settled) {
                                    settled = true
                                    if (rewardEarned) {
                                        promise.resolve(true)
                                    } else {
                                        promise.reject("AD_SKIPPED", "Watch the full ad to earn +2 credits.")
                                    }
                                }
                            }

                            override fun adNotDisplayed(a: Ad?) {
                                if (!settled) {
                                    settled = true
                                    promise.reject("AD_NOT_DISPLAYED", "Could not display rewarded video.")
                                }
                            }
                        })
                    }

                    override fun onFailedToReceiveAd(failedAd: Ad?) {
                        Log.w(TAG, "Rewarded video failed (${failedAd?.errorMessage}), trying automatic ad fallback")
                        val fallbackAd = StartAppAd(host)
                        fallbackAd.loadAd(StartAppAd.AdMode.AUTOMATIC, object : AdEventListener {
                            override fun onReceiveAd(ad2: Ad) {
                                fallbackAd.showAd(object : AdDisplayListener {
                                    override fun adDisplayed(a: Ad?) {}
                                    override fun adClicked(a: Ad?) {}
                                    override fun adHidden(a: Ad?) {
                                        if (!settled) {
                                            settled = true
                                            promise.resolve(true)
                                        }
                                    }

                                    override fun adNotDisplayed(a: Ad?) {
                                        if (!settled) {
                                            settled = true
                                            promise.reject("AD_NOT_DISPLAYED", "Could not display ad.")
                                        }
                                    }
                                })
                            }

                            override fun onFailedToReceiveAd(failed2: Ad?) {
                                if (!settled) {
                                    settled = true
                                    val msg = failed2?.errorMessage ?: failedAd?.errorMessage ?: "No ads available right now."
                                    promise.reject("AD_LOAD_FAILED", msg)
                                }
                            }
                        })
                    }
                })
            } catch (e: Exception) {
                promise.reject("AD_ERROR", e.message ?: "Failed to load rewarded video", e)
            }
        }
    }
}

