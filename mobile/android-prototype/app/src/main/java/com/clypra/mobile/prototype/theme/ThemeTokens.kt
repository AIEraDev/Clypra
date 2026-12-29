package com.clypra.mobile.prototype.theme

import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clypra.mobile.prototype.R

/**
 * Design tokens matching mobile/docs/design-tokens.json (v1.0.0)
 * and desktop src/store/themeRegistry.ts. No raw hex values in screens.
 */
@Immutable
data class ClypraPalette(
    val isDark: Boolean,
    val bgCanvas: Color,
    val bgPreview: Color,
    val surfaceCard: Color,
    val surfaceRaised: Color,
    val surfaceFloating: Color,
    val surfaceScrim: Color,
    val borderDefault: Color,
    val borderSoft: Color,
    val textPrimary: Color,
    val textMuted: Color,
    val accentPrimary: Color,
    val accentOnPrimary: Color,
    val accentSoft: Color,
    val success: Color,
    val warning: Color,
    val danger: Color,
    val onDanger: Color,
    val timelineBg: Color,
    val timelineRulerBg: Color,
    val timelinePlayhead: Color,
    val timelineSnapGuide: Color,
    val trackVideoFill: Color,
    val trackVideoBorder: Color,
    val trackOverlayFill: Color,
    val trackOverlayBorder: Color,
    val trackAudioFill: Color,
    val trackAudioBorder: Color,
    val trackTextFill: Color,
    val trackTextBorder: Color,
    val trackCaptionFill: Color,
    val trackFilterFill: Color,
    val trackCaptionBorder: Color
)

val DarkClypraPalette = ClypraPalette(
    isDark = true,
    bgCanvas = Color(0xFF0B0E12),
    bgPreview = Color(0xFF07080B),
    surfaceCard = Color(0xFF12171D),
    surfaceRaised = Color(0xFF1A2028),
    surfaceFloating = Color(0xFF1C2530),
    surfaceScrim = Color(0xB807080B),
    borderDefault = Color(0xFF27313B),
    borderSoft = Color(0xFF35414E),
    textPrimary = Color(0xFFEDF2F4),
    textMuted = Color(0xFF8B9CA4),
    accentPrimary = Color(0xFF5AB8D4),
    accentOnPrimary = Color(0xFF0B0E12),
    accentSoft = Color(0xFF86CDE0),
    success = Color(0xFF4FB39A),
    warning = Color(0xFFF0B429),
    danger = Color(0xFFE26061),
    onDanger = Color(0xFFFFFFFF),
    timelineBg = Color(0xFF0E141A),
    timelineRulerBg = Color(0xFF121A22),
    timelinePlayhead = Color(0xFFEDF2F4),
    timelineSnapGuide = Color(0xFF10B981),
    trackVideoFill = Color(0xFF28477F),
    trackVideoBorder = Color(0xFF3B65B0),
    trackOverlayFill = Color(0xFF3B2D6E),
    trackOverlayBorder = Color(0xFF8B5CF6),
    trackAudioFill = Color(0xFF194D42),
    trackAudioBorder = Color(0xFF2EA88C),
    trackTextFill = Color(0xFF5C3D1E),
    trackTextBorder = Color(0xFFD98A36),
    trackCaptionFill = Color(0xFF4B2E4D),
    trackFilterFill = Color(0xFF0F766E),
    trackCaptionBorder = Color(0xFFC06CC6)
)

val LightClypraPalette = ClypraPalette(
    isDark = false,
    bgCanvas = Color(0xFFF4F6F8),
    bgPreview = Color(0xFF0B0E12),
    surfaceCard = Color(0xFFFFFFFF),
    surfaceRaised = Color(0xFFE8ECF0),
    surfaceFloating = Color(0xFFFFFFFF),
    surfaceScrim = Color(0x7A0B0E12),
    borderDefault = Color(0xFFD0D8E0),
    borderSoft = Color(0xFFB0BCC8),
    textPrimary = Color(0xFF111827),
    textMuted = Color(0xFF53636D),
    accentPrimary = Color(0xFF2A7D99),
    accentOnPrimary = Color(0xFFFFFFFF),
    accentSoft = Color(0xFF3F9FBC),
    success = Color(0xFF1F8A70),
    warning = Color(0xFFB7791F),
    danger = Color(0xFFDC2626),
    onDanger = Color(0xFFFFFFFF),
    timelineBg = Color(0xFFE9EEF3),
    timelineRulerBg = Color(0xFFDFE6ED),
    timelinePlayhead = Color(0xFF111827),
    timelineSnapGuide = Color(0xFF059669),
    trackVideoFill = Color(0xFF28477F),
    trackVideoBorder = Color(0xFF1D3563),
    trackOverlayFill = Color(0xFF4C3691),
    trackOverlayBorder = Color(0xFF6D4FD1),
    trackAudioFill = Color(0xFF195E4F),
    trackAudioBorder = Color(0xFF11453A),
    trackTextFill = Color(0xFF7C4F1D),
    trackTextBorder = Color(0xFF593812),
    trackCaptionFill = Color(0xFF633566),
    trackFilterFill = Color(0xFF0D9488),
    trackCaptionBorder = Color(0xFF47244A)
)

object ClypraSpacing {
    val xxs = 2.dp
    val xs = 4.dp
    val sm = 8.dp
    val md = 12.dp
    val lg = 16.dp
    val xl = 24.dp
    val xxl = 32.dp
    val touchMin = 48.dp
}

object ClypraRadius {
    val clip = 0.dp
    val xs = 4.dp
    val sm = 8.dp
    val md = 12.dp
    val lg = 16.dp
    val sheet = 24.dp
    val pill = 999.dp
}

object ClypraMotion {
    const val MICRO_MS = 100
    const val FAST_MS = 160
    const val STANDARD_MS = 240
    const val SHEET_MS = 280
    const val HERO_MS = 320
    const val REDUCED_MS = 120

    fun <T> sheetSpring() = spring<T>(dampingRatio = 0.85f, stiffness = 380f)
    fun <T> clipLiftSpring() = spring<T>(dampingRatio = 0.78f, stiffness = 500f)
    fun <T> snapSpring() = spring<T>(dampingRatio = 0.90f, stiffness = Spring.StiffnessMedium)
}

val LocalClypraPalette = staticCompositionLocalOf { DarkClypraPalette }

/**
 * Exact latest desktop UI font family: Google Sans Flex
 * (converted from clypra/src/assets/fonts/google-sans-flex-latin-full-normal.woff2;
 * see desktop src/store/settingsStore.ts:37 and src/store/themeRegistry.ts:374).
 */
@OptIn(ExperimentalTextApi::class)
val ClypraGoogleSansFlex = FontFamily(
    Font(
        resId = R.font.google_sans_flex,
        weight = FontWeight.Normal,
        variationSettings = FontVariation.Settings(FontVariation.weight(400))
    ),
    Font(
        resId = R.font.google_sans_flex,
        weight = FontWeight.Medium,
        variationSettings = FontVariation.Settings(FontVariation.weight(500))
    ),
    Font(
        resId = R.font.google_sans_flex,
        weight = FontWeight.SemiBold,
        variationSettings = FontVariation.Settings(FontVariation.weight(600))
    ),
    Font(
        resId = R.font.google_sans_flex,
        weight = FontWeight.Bold,
        variationSettings = FontVariation.Settings(FontVariation.weight(700))
    )
)

val ClypraTypography = Typography(
    headlineSmall = TextStyle(fontFamily = ClypraGoogleSansFlex, fontSize = 22.sp, lineHeight = 28.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.4).sp),
    titleMedium = TextStyle(fontFamily = ClypraGoogleSansFlex, fontSize = 17.sp, lineHeight = 22.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.3).sp),
    titleSmall = TextStyle(fontFamily = ClypraGoogleSansFlex, fontSize = 15.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.15).sp),
    bodyMedium = TextStyle(fontFamily = ClypraGoogleSansFlex, fontSize = 13.5.sp, lineHeight = 19.sp, fontWeight = FontWeight.Normal),
    labelMedium = TextStyle(fontFamily = ClypraGoogleSansFlex, fontSize = 12.sp, lineHeight = 16.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.1.sp),
    labelSmall = TextStyle(fontFamily = ClypraGoogleSansFlex, fontSize = 10.5.sp, lineHeight = 13.sp, fontWeight = FontWeight.Medium, letterSpacing = 0.15.sp),
    bodySmall = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 10.5.sp, lineHeight = 13.sp, fontWeight = FontWeight.SemiBold)
)

@Composable
fun ClypraTheme(
    darkTheme: Boolean,
    content: @Composable () -> Unit
) {
    val palette = if (darkTheme) DarkClypraPalette else LightClypraPalette
    val colorScheme = if (darkTheme) {
        darkColorScheme(
            primary = palette.accentPrimary,
            onPrimary = palette.accentOnPrimary,
            background = palette.bgCanvas,
            onBackground = palette.textPrimary,
            surface = palette.surfaceCard,
            onSurface = palette.textPrimary,
            surfaceVariant = palette.surfaceRaised,
            onSurfaceVariant = palette.textMuted,
            error = palette.danger,
            onError = palette.onDanger,
            outline = palette.borderDefault
        )
    } else {
        lightColorScheme(
            primary = palette.accentPrimary,
            onPrimary = palette.accentOnPrimary,
            background = palette.bgCanvas,
            onBackground = palette.textPrimary,
            surface = palette.surfaceCard,
            onSurface = palette.textPrimary,
            surfaceVariant = palette.surfaceRaised,
            onSurfaceVariant = palette.textMuted,
            error = palette.danger,
            onError = palette.onDanger,
            outline = palette.borderDefault
        )
    }
    val view = androidx.compose.ui.platform.LocalView.current
    if (!view.isInEditMode) {
        androidx.compose.runtime.SideEffect {
            var ctx = view.context
            while (ctx is android.content.ContextWrapper && ctx !is android.app.Activity) {
                ctx = ctx.baseContext
            }
            val window = (ctx as? android.app.Activity)?.window ?: return@SideEffect
            val controller = androidx.core.view.WindowCompat.getInsetsController(window, window.decorView)
            controller.isAppearanceLightStatusBars = !darkTheme
            controller.isAppearanceLightNavigationBars = !darkTheme
        }
    }
    CompositionLocalProvider(LocalClypraPalette provides palette) {
        MaterialTheme(
            colorScheme = colorScheme,
            typography = ClypraTypography,
            content = content
        )
    }
}
