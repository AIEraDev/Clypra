package com.clypra.mobile.prototype.ui.capture

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Matrix
import android.graphics.SurfaceTexture
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.MediaMetadataRetriever
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.provider.Settings
import android.view.Surface
import android.view.TextureView
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.TextButton
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Cameraswitch
import androidx.compose.material.icons.outlined.FlashOff
import androidx.compose.material.icons.outlined.FlashOn
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import com.clypra.mobile.app.ClypraEngine
import com.clypra.mobile.prototype.model.MediaAsset
import com.clypra.mobile.prototype.model.MediaKind
import com.clypra.mobile.prototype.state.HomeTab
import com.clypra.mobile.prototype.state.PrototypeStore
import com.clypra.mobile.prototype.theme.LocalClypraPalette
import com.clypra.mobile.prototype.ui.ClypraIcons
import kotlinx.coroutines.delay
import java.io.File
import java.util.Locale
import java.util.UUID

/**
 * Real Camera2 + TextureView + MediaRecorder capture booth (zero extra Gradle dependencies,
 * zero DummyFixtures). Records H.264/AAC `.mp4` straight into `files/media/cam_<id>.mp4`.
 */
@Composable
fun CaptureScreen(store: PrototypeStore) {
    val palette = LocalClypraPalette.current
    val context = LocalContext.current

    var hasCameraPerm by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        )
    }
    var hasAudioPerm by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        )
    }
    var permissionRequested by remember { mutableStateOf(false) }

    var useFront by remember { mutableStateOf(false) }
    var torchOn by remember { mutableStateOf(false) }
    var isRecording by remember { mutableStateOf(false) }
    var elapsedSec by remember { mutableDoubleStateOf(0.0) }
    var recordedFile by remember { mutableStateOf<File?>(null) }
    var recordedDurationSec by remember { mutableDoubleStateOf(0.0) }
    var statusError by remember { mutableStateOf<String?>(null) }

    val holder = remember { Camera2BoothController(context.applicationContext) }
    val devLogEngine = remember { ClypraEngine() }

    val permLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { res ->
        hasCameraPerm = res[Manifest.permission.CAMERA] == true ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        hasAudioPerm = res[Manifest.permission.RECORD_AUDIO] == true ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        permissionRequested = true
        devLogEngine.devLog("capture", "info", "camera_permission", "{\"granted\":$hasCameraPerm}")
    }

    LaunchedEffect(Unit) {
        if (!hasCameraPerm) {
            permLauncher.launch(arrayOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO))
        }
    }

    LaunchedEffect(isRecording) {
        if (isRecording) {
            val startedMs = System.currentTimeMillis()
            while (isRecording) {
                elapsedSec = (System.currentTimeMillis() - startedMs) / 1000.0
                delay(100L)
            }
        }
    }

    DisposableEffect(Unit) {
        onDispose {
            holder.release()
        }
    }

    Box(modifier = Modifier.fillMaxSize().background(Color.Black)) {
        if (hasCameraPerm) {
            AndroidView(
                modifier = Modifier.fillMaxSize(),
                factory = { ctx ->
                    TextureView(ctx).apply {
                        surfaceTextureListener = object : TextureView.SurfaceTextureListener {
                            override fun onSurfaceTextureAvailable(st: SurfaceTexture, w: Int, h: Int) {
                                applyPreviewAspectFill(this@apply, w, h, 1280, 720)
                                holder.attachAndOpen(st, useFront, torchOn) { err -> statusError = err }
                            }
                            override fun onSurfaceTextureSizeChanged(st: SurfaceTexture, w: Int, h: Int) {
                                applyPreviewAspectFill(this@apply, w, h, 1280, 720)
                            }
                            override fun onSurfaceTextureDestroyed(st: SurfaceTexture): Boolean {
                                holder.release()
                                return true
                            }
                            override fun onSurfaceTextureUpdated(st: SurfaceTexture) {}
                        }
                    }
                }
            )
        } else {
            val hasPhysicalCamera = remember(context) {
                runCatching {
                    val mgr = context.getSystemService(android.hardware.camera2.CameraManager::class.java)
                    mgr?.cameraIdList?.isNotEmpty() == true
                }.getOrDefault(true)
            }
            Column(
                modifier = Modifier.align(Alignment.Center).padding(horizontal = 32.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                Box(
                    modifier = Modifier
                        .size(68.dp)
                        .clip(RoundedCornerShape(18.dp))
                        .background(palette.accentPrimary.copy(alpha = 0.14f)),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(painterResource(ClypraIcons.LaunchCameraBooth), contentDescription = null, tint = palette.accentPrimary, modifier = Modifier.size(28.dp))
                }
                if (!hasPhysicalCamera) {
                    Text("Camera unavailable", color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.Bold)
                    Text(
                        "No camera was detected on this device. Import existing videos or photos to start editing.",
                        color = Color.White.copy(alpha = 0.7f),
                        fontSize = 13.sp,
                        textAlign = TextAlign.Center
                    )
                    Button(
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary),
                        onClick = {
                            holder.release()
                            store.returnFromCapture()
                            if (store.projects.isEmpty()) {
                                store.createProject("Imported Edit", store.defaultAspect, openPickerAfter = true)
                            } else {
                                store.openProject(store.projects.first().id)
                                store.activeSheet = com.clypra.mobile.prototype.state.EditorSheet.MEDIA_PICKER
                            }
                        }
                    ) { Text("Import Media", fontWeight = FontWeight.Bold) }
                } else {
                    Text("Camera access needed", color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.Bold)
                Text(
                    "Enable Camera access to record real video clips straight into Clypra.",
                    color = Color.White.copy(alpha = 0.7f),
                    fontSize = 13.sp,
                    textAlign = TextAlign.Center
                )
                Button(
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = palette.accentPrimary, contentColor = palette.accentOnPrimary),
                    onClick = {
                        if (permissionRequested) {
                            context.startActivity(
                                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
                                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            )
                        } else {
                            permLauncher.launch(arrayOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO))
                        }
                    }
                ) { Text(if (permissionRequested) "Open Settings" else "Allow Camera", fontWeight = FontWeight.Bold) }
                }
            }
        }

        var showDiscardConfirm by remember { mutableStateOf(false) }

        val requestClose: () -> Unit = {
            if (isRecording) {
                showDiscardConfirm = true
            } else {
                holder.release()
                store.returnFromCapture()
            }
        }

        BackHandler(enabled = true) {
            if (showDiscardConfirm) {
                showDiscardConfirm = false
            } else {
                requestClose()
            }
        }

        // Top controls
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .statusBarsPadding()
                .padding(horizontal = 16.dp, vertical = 12.dp)
                .align(Alignment.TopCenter),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .size(38.dp)
                    .clip(CircleShape)
                    .background(Color.Black.copy(alpha = 0.45f))
                    .clickable { requestClose() },
                contentAlignment = Alignment.Center
            ) {
                Icon(painterResource(ClypraIcons.Close), contentDescription = "Close camera", tint = Color.White, modifier = Modifier.size(16.dp))
            }
            Spacer(Modifier.weight(1f))
            Surface(color = Color.Black.copy(alpha = if (isRecording) 0.62f else 0.45f), shape = CircleShape) {
                Row(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    if (isRecording) {
                        Box(Modifier.size(8.dp).clip(CircleShape).background(palette.danger))
                        val s = elapsedSec.toInt().coerceAtLeast(0)
                        Text(
                            String.format(Locale.US, "%02d:%02d", s / 60, s % 60),
                            color = Color.White,
                            style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 13.sp, fontFeatureSettings = "tnum")
                        )
                    } else {
                        Text(store.defaultAspect, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
            Spacer(Modifier.weight(1f))
            if (hasCameraPerm && !useFront) {
                Box(
                    modifier = Modifier
                        .size(38.dp)
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.45f))
                        .clickable {
                            torchOn = !torchOn
                            holder.setTorch(torchOn)
                        },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        if (torchOn) Icons.Outlined.FlashOn else Icons.Outlined.FlashOff,
                        contentDescription = "Torch",
                        tint = if (torchOn) Color.Yellow else Color.White,
                        modifier = Modifier.size(18.dp)
                    )
                }
            } else {
                Spacer(Modifier.size(38.dp))
            }
        }

        statusError?.let { msg ->
            Surface(
                color = palette.danger.copy(alpha = 0.85f),
                shape = CircleShape,
                modifier = Modifier.align(Alignment.TopCenter).statusBarsPadding().padding(top = 62.dp)
            ) {
                Text(msg, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp))
            }
        }

        // Bottom controls
        if (hasCameraPerm) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(horizontal = 28.dp, vertical = 28.dp)
                    .align(Alignment.BottomCenter),
                verticalAlignment = Alignment.CenterVertically
            ) {
                if (recordedFile != null && !isRecording) {
                    Surface(
                        color = Color.Black.copy(alpha = 0.55f),
                        shape = CircleShape,
                        modifier = Modifier.clickable {
                            recordedFile?.delete()
                            recordedFile = null
                            recordedDurationSec = 0.0
                            elapsedSec = 0.0
                        }
                    ) {
                        Text("Retake", color = Color.White, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp))
                    }
                } else {
                    Box(
                        modifier = Modifier
                            .size(46.dp)
                            .clip(CircleShape)
                            .background(Color.Black.copy(alpha = 0.48f))
                            .clickable(enabled = !isRecording) {
                                useFront = !useFront
                                torchOn = false
                                holder.switchCamera(useFront) { err -> statusError = err }
                            },
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(Icons.Outlined.Cameraswitch, contentDescription = "Switch camera", tint = Color.White, modifier = Modifier.size(20.dp))
                    }
                }

                Spacer(Modifier.weight(1f))

                // Shutter
                Box(
                    modifier = Modifier
                        .size(74.dp)
                        .clip(CircleShape)
                        .border(4.dp, Color.White, CircleShape)
                        .clickable {
                            if (isRecording) {
                                val saved = holder.stopRecording()
                                isRecording = false
                                if (saved != null && saved.exists() && saved.length() > 4096) {
                                    recordedFile = saved
                                    recordedDurationSec = probeDuration(saved, elapsedSec)
                                    devLogEngine.devLog("capture", "info", "capture_saved", String.format(Locale.US, "{\"file\":\"%s\",\"dur\":%.2f}", saved.name, recordedDurationSec))
                                } else {
                                    saved?.delete()
                                    statusError = "Recording too short — try again."
                                }
                            } else {
                                statusError = null
                                recordedFile?.delete()
                                recordedFile = null
                                elapsedSec = 0.0
                                val ok = holder.startRecording(hasAudioPerm) { err -> statusError = err }
                                isRecording = ok
                            }
                        },
                    contentAlignment = Alignment.Center
                ) {
                    Box(
                        modifier = Modifier
                            .size(if (isRecording) 28.dp else 60.dp)
                            .clip(if (isRecording) RoundedCornerShape(6.dp) else CircleShape)
                            .background(palette.danger)
                    )
                }

                Spacer(Modifier.weight(1f))

                val ready = recordedFile
                if (ready != null && !isRecording) {
                    Surface(
                        color = palette.accentPrimary,
                        shape = CircleShape,
                        modifier = Modifier.clickable {
                            val dur = recordedDurationSec.coerceAtLeast(0.5)
                            holder.release()
                            store.createProject("Camera Take", store.defaultAspect, openPickerAfter = false)
                            store.importMediaAssets(
                                listOf(MediaAsset(ready.absolutePath, ready.name, MediaKind.VIDEO, dur, store.defaultAspect, 0xFF28477F)),
                                asOverlay = false
                            )
                            recordedFile = null
                        }
                    ) {
                        Text("Use Clip", color = palette.accentOnPrimary, fontSize = 13.5.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp))
                    }
                } else {
                    Spacer(Modifier.size(46.dp))
                }
            }
        }

        if (showDiscardConfirm) {
            AlertDialog(
                onDismissRequest = { showDiscardConfirm = false },
                title = { Text("Discard recording?") },
                text = { Text("The active camera take will be discarded.") },
                confirmButton = {
                    Button(
                        onClick = {
                            showDiscardConfirm = false
                            holder.stopRecording()
                            recordedFile?.let { runCatching { it.delete() } }
                            recordedFile = null
                            holder.release()
                            store.returnFromCapture()
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = palette.danger, contentColor = Color.White)
                    ) { Text("Discard & Exit") }
                },
                dismissButton = {
                    TextButton(onClick = { showDiscardConfirm = false }) { Text("Keep Recording") }
                }
            )
        }
    }
}

private fun probeDuration(file: File, fallbackSec: Double): Double = runCatching {
    val mmr = MediaMetadataRetriever()
    mmr.setDataSource(file.absolutePath)
    val ms = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
    mmr.release()
    if (ms > 200L) ms / 1000.0 else fallbackSec.coerceAtLeast(0.5)
}.getOrElse { fallbackSec.coerceAtLeast(0.5) }

/**
 * Center-crops the 1280x720 Camera2 SurfaceTexture onto any screen aspect ratio (e.g. 9:20 S21)
 * so the live viewfinder matches the unstretched 9:16 recorded clip with 1:1 sensor proportions.
 */
private fun applyPreviewAspectFill(tv: TextureView, viewW: Int, viewH: Int, bufW: Int, bufH: Int) {
    if (viewW <= 0 || viewH <= 0 || bufW <= 0 || bufH <= 0) return
    val isPortraitView = viewH >= viewW
    val dispW = if (isPortraitView) minOf(bufW, bufH).toFloat() else maxOf(bufW, bufH).toFloat()
    val dispH = if (isPortraitView) maxOf(bufW, bufH).toFloat() else minOf(bufW, bufH).toFloat()
    val viewRatio = viewW.toFloat() / viewH.toFloat()
    val dispRatio = dispW / dispH
    val (scaleX, scaleY) = if (dispRatio > viewRatio) {
        (dispRatio / viewRatio) to 1f
    } else {
        1f to (viewRatio / dispRatio)
    }
    tv.setTransform(Matrix().apply { setScale(scaleX, scaleY, viewW / 2f, viewH / 2f) })
}

private class Camera2BoothController(private val context: Context) {
    private val manager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
    private var thread: HandlerThread? = null
    private var handler: Handler? = null
    private var camera: CameraDevice? = null
    private var session: CameraCaptureSession? = null
    private var previewBuilder: CaptureRequest.Builder? = null
    private var surfaceTexture: SurfaceTexture? = null
    private var recorder: MediaRecorder? = null
    private var activeFile: File? = null
    private var activeCamId: String? = null
    private var torchEnabled = false

    private fun ensureThread() {
        if (thread == null) {
            thread = HandlerThread("clypra-camera2").also { it.start(); handler = Handler(it.looper) }
        }
    }

    @SuppressLint("MissingPermission")
    fun attachAndOpen(st: SurfaceTexture, useFront: Boolean, torch: Boolean, onError: (String) -> Unit) {
        surfaceTexture = st
        torchEnabled = torch
        ensureThread()
        val camId = pickCameraId(useFront) ?: run {
            onError("No camera found on this device")
            return
        }
        activeCamId = camId
        runCatching {
            manager.openCamera(camId, object : CameraDevice.StateCallback() {
                override fun onOpened(device: CameraDevice) {
                    camera = device
                    startPreview(onError)
                }
                override fun onDisconnected(device: CameraDevice) {
                    device.close()
                    camera = null
                }
                override fun onError(device: CameraDevice, error: Int) {
                    device.close()
                    camera = null
                    onError("Camera error ($error)")
                }
            }, handler)
        }.onFailure {
            onError("Couldn't open camera")
        }
    }

    fun switchCamera(useFront: Boolean, onError: (String) -> Unit) {
        closeCamera()
        surfaceTexture?.let { attachAndOpen(it, useFront, false, onError) }
    }

    fun setTorch(on: Boolean) {
        torchEnabled = on
        val b = previewBuilder ?: return
        val s = session ?: return
        b.set(CaptureRequest.FLASH_MODE, if (on) CaptureRequest.FLASH_MODE_TORCH else CaptureRequest.FLASH_MODE_OFF)
        runCatching { s.setRepeatingRequest(b.build(), null, handler) }
    }

    private fun startPreview(onError: (String) -> Unit) {
        val dev = camera ?: return
        val st = surfaceTexture ?: return
        st.setDefaultBufferSize(1280, 720)
        val previewSurface = Surface(st)
        runCatching {
            val req = dev.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                addTarget(previewSurface)
                set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO)
                set(CaptureRequest.FLASH_MODE, if (torchEnabled) CaptureRequest.FLASH_MODE_TORCH else CaptureRequest.FLASH_MODE_OFF)
            }
            previewBuilder = req
            @Suppress("DEPRECATION")
            dev.createCaptureSession(listOf(previewSurface), object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(s: CameraCaptureSession) {
                    session = s
                    runCatching { s.setRepeatingRequest(req.build(), null, handler) }
                }
                override fun onConfigureFailed(s: CameraCaptureSession) {
                    onError("Preview unavailable")
                }
            }, handler)
        }.onFailure { onError("Failed to start preview") }
    }

    fun startRecording(withAudio: Boolean, onError: (String) -> Unit): Boolean {
        val dev = camera ?: run { onError("Camera not ready"); return false }
        val st = surfaceTexture ?: run { onError("Surface not ready"); return false }
        return runCatching {
            val mediaDir = File(context.filesDir, "media").apply { mkdirs() }
            val out = File(mediaDir, "cam_${UUID.randomUUID().toString().take(8)}.mp4")
            activeFile = out
            val mr = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) MediaRecorder(context) else @Suppress("DEPRECATION") MediaRecorder()
            mr.apply {
                if (withAudio) setAudioSource(MediaRecorder.AudioSource.MIC)
                setVideoSource(MediaRecorder.VideoSource.SURFACE)
                setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
                setOutputFile(out.absolutePath)
                setVideoEncodingBitRate(6_000_000)
                setVideoFrameRate(30)
                setVideoSize(1280, 720)
                setVideoEncoder(MediaRecorder.VideoEncoder.H264)
                if (withAudio) {
                    setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
                    setAudioEncodingBitRate(128_000)
                    setAudioSamplingRate(48_000)
                }
                val sensorOrientation = activeCamId?.let { id ->
                    runCatching { manager.getCameraCharacteristics(id).get(CameraCharacteristics.SENSOR_ORIENTATION) }.getOrNull()
                } ?: 90
                setOrientationHint(sensorOrientation)
                prepare()
            }
            recorder = mr
            val previewSurface = Surface(st)
            val recSurface = mr.surface
            session?.close()
            val req = dev.createCaptureRequest(CameraDevice.TEMPLATE_RECORD).apply {
                addTarget(previewSurface)
                addTarget(recSurface)
                set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO)
                set(CaptureRequest.FLASH_MODE, if (torchEnabled) CaptureRequest.FLASH_MODE_TORCH else CaptureRequest.FLASH_MODE_OFF)
            }
            previewBuilder = req
            @Suppress("DEPRECATION")
            dev.createCaptureSession(listOf(previewSurface, recSurface), object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(s: CameraCaptureSession) {
                    session = s
                    runCatching { s.setRepeatingRequest(req.build(), null, handler) }
                    runCatching { mr.start() }.onFailure { onError("Recorder failed") }
                }
                override fun onConfigureFailed(s: CameraCaptureSession) {
                    onError("Recording session failed")
                }
            }, handler)
            // Camera capture session started (logged by caller)
            true
        }.getOrElse {
            onError("Could not start recording")
            false
        }
    }

    fun stopRecording(): File? {
        runCatching { recorder?.stop() }
        runCatching { recorder?.release() }
        recorder = null
        val saved = activeFile
        activeFile = null
        if (camera != null && surfaceTexture != null) {
            startPreview {}
        }
        return saved
    }

    private fun pickCameraId(useFront: Boolean): String? {
        val want = if (useFront) CameraCharacteristics.LENS_FACING_FRONT else CameraCharacteristics.LENS_FACING_BACK
        return manager.cameraIdList.firstOrNull { id ->
            manager.getCameraCharacteristics(id).get(CameraCharacteristics.LENS_FACING) == want
        } ?: manager.cameraIdList.firstOrNull()
    }

    private fun closeCamera() {
        runCatching { session?.close() }
        session = null
        runCatching { camera?.close() }
        camera = null
    }

    fun release() {
        runCatching { recorder?.stop() }
        runCatching { recorder?.release() }
        recorder = null
        closeCamera()
        thread?.quitSafely()
        thread = null
        handler = null
    }
}
