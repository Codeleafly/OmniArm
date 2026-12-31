package dev.omniarm.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.omniarm.app.BuildConfig
import dev.omniarm.app.network.ConnectionState

data class ArmUiState(
    val esp32Url: String = "http://192.168.4.1",
    val apiToken: String = "",
    val allowLanHttp: Boolean = false,
    val base: Float = 90f,
    val shoulder: Float = 90f,
    val elbow: Float = 90f,
    val claw: Float = 90f,
    val cameraGranted: Boolean = false,
    val torchOn: Boolean = false,
    val lastPhotoInfo: String? = null,
    val ledOn: Boolean = false,
    val estop: Boolean = false,
    val speedLevel: String = "normal",
    val cliServerUrl: String = "",
    val cliConnectionState: ConnectionState = ConnectionState.DISCONNECTED,
    val cliLatencyMs: Long? = null,
    val cliError: String? = null,
    val cliPaused: Boolean = false,
    val telemetryLine: String = "Angles: — | Queue: 0 | Interrupts: 0",
    val statusText: String = "Ready — connect phone to OmniArm-XXXX AP or CLI server",
)

private val CompactButtonPadding = PaddingValues(horizontal = 6.dp, vertical = 8.dp)

@Composable
fun OmniArmHomeScreen(
    state: ArmUiState,
    onUrlChange: (String) -> Unit,
    onTokenChange: (String) -> Unit,
    onAllowLanHttpChange: (Boolean) -> Unit,
    onCliUrlChange: (String) -> Unit,
    onConnectCli: () -> Unit,
    onDisconnectCli: () -> Unit,
    onTogglePauseCli: () -> Unit,
    onJointChange: (joint: String, value: Float) -> Unit,
    onRequestCamera: () -> Unit,
    onToggleTorch: () -> Unit,
    onTestPhoto: () -> Unit,
    onToggleLed: () -> Unit,
    onCenterSeq: () -> Unit,
    onSweepTest: () -> Unit,
    onWaveDemo: () -> Unit,
    onGrip: (state: String) -> Unit,
    onSpeedChange: (level: String) -> Unit,
    onRefreshStatus: () -> Unit,
    onDiscoverCli: () -> Unit,
    onInterrupt: () -> Unit,
    onEstopEngage: () -> Unit,
    onEstopClear: () -> Unit,
    onHome: () -> Unit,
    onDemoPickDrop: () -> Unit,
) {
    val isCliConnected = state.cliConnectionState == ConnectionState.CONNECTED
    val isCliActive = state.cliConnectionState != ConnectionState.DISCONNECTED

    Surface(
        modifier = Modifier.fillMaxSize(),
        color = MaterialTheme.colorScheme.background,
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .systemBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column {
                    Text(
                        text = "OmniArm",
                        style = MaterialTheme.typography.headlineMedium,
                        fontWeight = FontWeight.Bold,
                    )
                    Text(
                        text = "4-DOF Arm + External Camera & AI Torch",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Text(
                    text = "v${BuildConfig.VERSION_NAME}",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.primary,
                )
            }

            // CLI Server WebSocket Connection Card
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerHigh),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text("CLI Server (WebSocket Hub)", style = MaterialTheme.typography.titleSmall)
                        val badgeText = buildString {
                            append(state.cliConnectionState.name)
                            if (isCliConnected && state.cliLatencyMs != null) {
                                append(" • ${state.cliLatencyMs}ms")
                            }
                            if (state.cliPaused) {
                                append(" • PAUSED")
                            }
                        }
                        Text(
                            text = badgeText,
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.Bold,
                            color = when {
                                state.cliPaused -> MaterialTheme.colorScheme.error
                                isCliConnected -> MaterialTheme.colorScheme.primary
                                isCliActive -> MaterialTheme.colorScheme.tertiary
                                else -> MaterialTheme.colorScheme.onSurfaceVariant
                            },
                        )
                    }
                    OutlinedTextField(
                        value = state.cliServerUrl,
                        onValueChange = onCliUrlChange,
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = true,
                        label = { Text("CLI Pairing URL (ws://IP:8765?code=...)") },
                    )
                    if (!state.cliError.isNullOrBlank()) {
                        Text(
                            text = state.cliError,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.error,
                        )
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        OutlinedButton(
                            onClick = onDiscoverCli,
                            modifier = Modifier.weight(1f),
                            contentPadding = CompactButtonPadding,
                        ) {
                            Text("AUTO-FIND CLI", maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium)
                        }
                        Button(
                            onClick = if (isCliActive) onDisconnectCli else onConnectCli,
                            modifier = Modifier.weight(1f),
                            contentPadding = CompactButtonPadding,
                            colors = ButtonDefaults.buttonColors(
                                containerColor = if (isCliActive) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary,
                            ),
                        ) {
                            Text(
                                if (isCliActive) "DISCONNECT" else "CONNECT CLI",
                                maxLines = 1,
                                softWrap = false,
                                overflow = TextOverflow.Ellipsis,
                                style = MaterialTheme.typography.labelMedium,
                            )
                        }
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                            Text(
                                text = "Allow Local LAN ws:// / http://",
                                style = MaterialTheme.typography.labelMedium,
                            )
                            Text(
                                text = "Opt-in for private LAN IP (192.168.x.x / 10.x.x.x). Global cleartext remains denied by default.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        Switch(
                            checked = state.allowLanHttp,
                            onCheckedChange = onAllowLanHttpChange,
                        )
                    }
                    if (isCliActive) {
                        OutlinedButton(
                            onClick = onTogglePauseCli,
                            modifier = Modifier.fillMaxWidth(),
                            contentPadding = CompactButtonPadding,
                        ) {
                            Text(
                                if (state.cliPaused) "RESUME AI CONTROL" else "PAUSE AI CONTROL (KILL-SWITCH)",
                                maxLines = 1,
                                softWrap = false,
                                overflow = TextOverflow.Ellipsis,
                                style = MaterialTheme.typography.labelMedium,
                            )
                        }
                    }
                }
            }

            // External Camera & Flashlight Card
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("External Camera2 & AI Flashlight", style = MaterialTheme.typography.titleSmall)
                    Text(
                        text = if (state.cameraGranted) {
                            "Camera2 ready for remote JPEG snapshots & live torch control (CLI: omniarm snap / omniarm torch)."
                        } else {
                            "Grant camera access to enable remote Camera2 snapshots & AI flashlight control."
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    if (!state.lastPhotoInfo.isNullOrBlank()) {
                        Text(
                            text = "Last Photo: ${state.lastPhotoInfo}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.primary,
                        )
                    }
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (!state.cameraGranted) {
                            OutlinedButton(
                                onClick = onRequestCamera,
                                modifier = Modifier.weight(1f),
                                contentPadding = CompactButtonPadding,
                            ) {
                                Text("GRANT CAMERA", maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis)
                            }
                        } else {
                            OutlinedButton(
                                onClick = onTestPhoto,
                                modifier = Modifier.weight(1f),
                                contentPadding = CompactButtonPadding,
                            ) {
                                Text("TEST PHOTO", maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis)
                            }
                        }
                        Button(
                            onClick = onToggleTorch,
                            modifier = Modifier.weight(1f),
                            contentPadding = CompactButtonPadding,
                            colors = ButtonDefaults.buttonColors(
                                containerColor = if (state.torchOn) {
                                    MaterialTheme.colorScheme.tertiary
                                } else {
                                    MaterialTheme.colorScheme.primary
                                },
                            ),
                        ) {
                            Text(if (state.torchOn) "FLASHLIGHT: ON" else "FLASHLIGHT: OFF", maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }

            // ESP32 Direct Endpoint Card
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("ESP32 Direct HTTP Endpoint", style = MaterialTheme.typography.titleSmall)
                    OutlinedTextField(
                        value = state.esp32Url,
                        onValueChange = onUrlChange,
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = true,
                        label = { Text("ESP32 URL (http://192.168.4.1)") },
                    )
                    OutlinedTextField(
                        value = state.apiToken,
                        onValueChange = onTokenChange,
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = true,
                        visualTransformation = PasswordVisualTransformation(),
                        label = { Text("Optional X-OmniArm-Token (memory only)") },
                    )
                    Text(
                        text = state.statusText,
                        style = MaterialTheme.typography.bodySmall,
                        color = if (state.estop) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Text(
                        text = state.telemetryLine,
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.primary,
                    )
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        OutlinedButton(
                            onClick = onRefreshStatus,
                            modifier = Modifier.weight(1f),
                            contentPadding = CompactButtonPadding,
                        ) {
                            Text("STATUS", maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium)
                        }
                        OutlinedButton(
                            onClick = onToggleLed,
                            modifier = Modifier.weight(1f),
                            contentPadding = CompactButtonPadding,
                        ) {
                            Text(if (state.ledOn) "LED ON" else "LED OFF", maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium)
                        }
                    }
                }
            }

            // Joint Sliders Card
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("Joint Controls (SG92R 180° — Soft Clamped)", style = MaterialTheme.typography.titleSmall)
                    JointSlider("BASE (D18 • Right)", state.base, 10f..170f) { onJointChange("base", it) }
                    JointSlider("SHOULDER (D19 • Right)", state.shoulder, 20f..160f) { onJointChange("shoulder", it) }
                    JointSlider("ELBOW (D23 • Right)", state.elbow, 20f..160f) { onJointChange("elbow", it) }
                    JointSlider("CLAW (D25 • Left)", state.claw, 35f..135f) { onJointChange("claw", it) }
                    Spacer(modifier = Modifier.height(4.dp))
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = { onGrip("open") }, modifier = Modifier.weight(1f)) { Text("OPEN") }
                        OutlinedButton(onClick = { onGrip("close") }, modifier = Modifier.weight(1f)) { Text("CLOSE") }
                    }
                }
            }

            // Calibration & Sequences Card
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Auto Calibration & Sequences", style = MaterialTheme.typography.titleSmall)
                    Button(onClick = onCenterSeq, modifier = Modifier.fillMaxWidth()) {
                        Text("AUTO 1-BY-1 CENTER 90° (SAFE)")
                    }
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = onSweepTest, modifier = Modifier.weight(1f), contentPadding = CompactButtonPadding) {
                            Text("WIRING TEST", maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis)
                        }
                        OutlinedButton(onClick = onHome, modifier = Modifier.weight(1f), contentPadding = CompactButtonPadding) {
                            Text("HOME 90°", maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis)
                        }
                    }
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = onWaveDemo, modifier = Modifier.weight(1f), contentPadding = CompactButtonPadding) {
                            Text("WAVE DEMO", maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis)
                        }
                        OutlinedButton(onClick = onDemoPickDrop, modifier = Modifier.weight(1f), contentPadding = CompactButtonPadding) {
                            Text("PICK & DROP", maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis)
                        }
                    }
                    Text("Speed: ${state.speedLevel.uppercase()}", style = MaterialTheme.typography.labelMedium)
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        OutlinedButton(onClick = { onSpeedChange("slow") }, modifier = Modifier.weight(1f), contentPadding = CompactButtonPadding) {
                            Text("SLOW", maxLines = 1, softWrap = false, style = MaterialTheme.typography.labelMedium)
                        }
                        OutlinedButton(onClick = { onSpeedChange("normal") }, modifier = Modifier.weight(1f), contentPadding = CompactButtonPadding) {
                            Text("NORMAL", maxLines = 1, softWrap = false, style = MaterialTheme.typography.labelMedium)
                        }
                        OutlinedButton(onClick = { onSpeedChange("fast") }, modifier = Modifier.weight(1f), contentPadding = CompactButtonPadding) {
                            Text("FAST", maxLines = 1, softWrap = false, style = MaterialTheme.typography.labelMedium)
                        }
                    }
                }
            }

            // Preemptive Interrupt & Emergency Stop
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Button(
                    onClick = onInterrupt,
                    modifier = Modifier.weight(1f),
                    contentPadding = CompactButtonPadding,
                    colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.tertiary),
                ) {
                    Text("STOP", maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium)
                }
                Button(
                    onClick = onEstopEngage,
                    modifier = Modifier.weight(1f),
                    contentPadding = CompactButtonPadding,
                    colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error),
                ) {
                    Text("E-STOP", maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium)
                }
                OutlinedButton(
                    onClick = onEstopClear,
                    modifier = Modifier.weight(1f),
                    contentPadding = CompactButtonPadding,
                ) {
                    Text("RESUME", maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium)
                }
            }

            // Circuit Wiring Reference (Matches circuit_images/ 100%)
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text("Circuit Reference (ESP32-WROOM-32 38-Pin)", style = MaterialTheme.typography.titleSmall)
                    Text("• No Purple Board — ESP32 sits beside 400-pt breadboard", style = MaterialTheme.typography.bodySmall)
                    Text("• BASE (1): D18 (Right) | SHOULDER (2): D19 (Right)", style = MaterialTheme.typography.bodySmall)
                    Text("• ELBOW (3): D23 (Right) | CLAW (4): D25 (Left)", style = MaterialTheme.typography.bodySmall)
                    Text("• Servo Orange/Yellow=Signal | Red=+5V | Brown=GND", style = MaterialTheme.typography.bodySmall)
                    Text("• 1000µF Cap: Long(+)->+5V | Stripe(-)->GND | Common GND", style = MaterialTheme.typography.bodySmall)
                    Text("• Power: External 5V/2A+ | SG92R 180° ONLY (never 360°)", style = MaterialTheme.typography.bodySmall)
                }
            }

            Spacer(modifier = Modifier.height(16.dp))
        }
    }
}

@Composable
private fun JointSlider(
    label: String,
    value: Float,
    range: ClosedFloatingPointRange<Float>,
    onValueChange: (Float) -> Unit,
) {
    Column {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(label, style = MaterialTheme.typography.labelLarge)
            Text("${value.toInt()}°", style = MaterialTheme.typography.labelLarge)
        }
        Slider(value = value, onValueChange = onValueChange, valueRange = range)
    }
}
