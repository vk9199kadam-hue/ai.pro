package com.aipro.viralshorts

import android.util.Log
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Locale
import java.util.UUID
import java.util.concurrent.Executors

class YoutubeDownloaderModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        private const val TAG = "YoutubeDownloader"
        @Volatile
        private var initialized = false
        private val initLock = Any()
        private val executor = Executors.newFixedThreadPool(3)
    }

    override fun getName(): String = "YoutubeDownloaderModule"

    private fun ensureInitialized() {
        if (initialized) return
        synchronized(initLock) {
            if (!initialized) {
                val appCtx = reactContext.applicationContext
                YoutubeDL.getInstance().init(appCtx)
                FFmpeg.getInstance().init(appCtx)
                try {
                    YoutubeDL.getInstance().updateYoutubeDL(appCtx, YoutubeDL.UpdateChannel._STABLE)
                } catch (e: Exception) {
                    Log.w(TAG, "yt-dlp self-update skipped: ${e.message}")
                }
                initialized = true
                Log.i(TAG, "YoutubeDL + FFmpeg initialized on device")
            }
        }
    }

    private fun formatTimestamp(seconds: Double): String {
        val total = maxOf(0, seconds.toInt())
        val hrs = total / 3600
        val mins = (total % 3600) / 60
        val secs = total % 60
        return String.format(Locale.US, "%02d:%02d:%02d", hrs, mins, secs)
    }

    @ReactMethod
    fun extractTranscript(url: String, promise: Promise) {
        executor.execute {
            val subDir = File(reactContext.cacheDir, "subs_${UUID.randomUUID()}")
            try {
                ensureInitialized()
                subDir.mkdirs()

                val request = YoutubeDLRequest(url)
                request.addOption("--no-playlist")
                request.addOption("--no-warnings")
                request.addOption("--skip-download")
                request.addOption("--write-subs")
                request.addOption("--write-auto-subs")
                request.addOption("--sub-langs", "en.*,en,hi.*,hi")
                request.addOption("--sub-format", "json3")
                request.addOption("-o", File(subDir, "%(id)s").absolutePath)

                YoutubeDL.getInstance().execute(request, null, null)

                val subFiles = subDir.listFiles { file ->
                    file.isFile && file.name.endsWith(".json3")
                }?.sortedBy { file ->
                    // Prefer manual English over auto-generated, then Hindi
                    when {
                        file.name.contains(".en.") -> 0
                        file.name.contains(".en-") -> 1
                        else -> 2
                    }
                }

                val segments = JSONArray()
                val targetFile = subFiles?.firstOrNull()
                if (targetFile != null) {
                    val root = JSONObject(targetFile.readText())
                    val events = root.optJSONArray("events")
                    if (events != null) {
                        for (i in 0 until events.length()) {
                            val ev = events.optJSONObject(i) ?: continue
                            val segs = ev.optJSONArray("segs") ?: continue
                            val sb = StringBuilder()
                            for (j in 0 until segs.length()) {
                                val segObj = segs.optJSONObject(j) ?: continue
                                sb.append(segObj.optString("utf8", ""))
                            }
                            val text = sb.toString().replace("\n", " ").trim()
                            if (text.isEmpty() || text == "[Music]" || text == "[Applause]") continue

                            val startSec = ev.optLong("tStartMs", 0L) / 1000.0
                            val durMs = ev.optLong("dDurationMs", 3000L)
                            val durSec = maxOf(0.5, durMs / 1000.0)

                            val item = JSONObject()
                            item.put("text", text)
                            item.put("start", startSec)
                            item.put("duration", durSec)
                            segments.put(item)
                        }
                    }
                }

                promise.resolve(segments.toString())
            } catch (e: Exception) {
                Log.e(TAG, "extractTranscript failed: ${e.message}", e)
                promise.reject("TRANSCRIPT_ERROR", e.message ?: "Failed to extract transcript on device", e)
            } finally {
                subDir.deleteRecursively()
            }
        }
    }

    @ReactMethod
    fun downloadClipSection(
        url: String,
        startSec: Double,
        endSec: Double,
        clipId: String,
        promise: Promise
    ) {
        executor.execute {
            try {
                ensureInitialized()
                val safeId = clipId.replace(Regex("[^A-Za-z0-9_-]"), "_")
                val outFile = File(reactContext.cacheDir, "ytclip_${safeId}.mp4")

                if (outFile.exists() && outFile.length() > 10240L) {
                    promise.resolve("file://${outFile.absolutePath}")
                    return@execute
                }

                val sectionArg = "*${formatTimestamp(startSec)}-${formatTimestamp(endSec)}"
                val request = YoutubeDLRequest(url)
                request.addOption("--no-playlist")
                request.addOption("--no-warnings")
                request.addOption("--download-sections", sectionArg)
                request.addOption(
                    "-f",
                    "best[height<=720][ext=mp4]/bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/best[height<=720]"
                )
                request.addOption("--merge-output-format", "mp4")
                request.addOption("--force-overwrites")
                request.addOption("-o", outFile.absolutePath)

                YoutubeDL.getInstance().execute(request, null, null)

                if (!outFile.exists() || outFile.length() < 1024L) {
                    throw IllegalStateException("Downloaded clip file is missing or empty")
                }

                promise.resolve("file://${outFile.absolutePath}")
            } catch (e: Exception) {
                Log.e(TAG, "downloadClipSection failed for $clipId: ${e.message}", e)
                promise.reject("DOWNLOAD_ERROR", e.message ?: "Failed to download clip on device", e)
            }
        }
    }
}

