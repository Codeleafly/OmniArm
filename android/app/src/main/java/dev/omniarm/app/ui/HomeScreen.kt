package dev.omniarm.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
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
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import dev.omniarm.app.BuildConfig

data class ArmUiState(
    val esp32Url: String = "http://192.168.4.1",
    val apiToken: String = "",
    val base: Float = 90f,
    val shoulder: Float = 90f,
    val elbow: Float = 90f,
    val claw: Float = 90f,
    val cameraGranted: Boolean = false,
    val torchOn: Boolean = false,
    val ledOn: Boolean = false,
    val estop: Boolean = false,
    val speedLevel: String = "normal",
    val cliServerUrl: String = "Not discovered yet",
    val telemetryLine: String = "Angles: — | Queue: 0 | Interrupts: 0",
    val statusText: String = "Ready — connect phone to OmniArm-XXXX AP",
)

@Composable
fun OmniArmHomeScreen(
    state: ArmUiState,
    onUrlChange: (String) -> Unit,
    onTokenChange: (String) -> Unit,
    onJointChange: (joint: String, value: Float) -> Unit,
    onRequestCamera: () -> Unit,
    onToggleTorch: () -> Unit,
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
    Surface(
        modifier = Modifier.fillMaxSize(),
        color = MaterialTheme.colorScheme.background,
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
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
                        text = "4-DOF Arm + External Camera & Torch",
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

            // Connection & Security Card
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("ESP32 Secure Endpoint", style = MaterialTheme.typography.titleSmall)
                    OutlinedTextField(
                        value = state.esp32Url,
                        onValueChange = onUrlChange,
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = true,
                        label = { Text("AP URL (http://192.168.4.1)") },
                    )
                    OutlinedTextField(
                        value = state.apiToken,
                        onValueChange = onTokenChange,
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = true,
                        visualTransformation = PasswordVisualTransformation(),
                        label = { Text("Optional X-OmniArm-Token") },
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
                    Text(
                        text = "CLI Server: ${state.cliServerUrl}",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = onRefreshStatus, modifier = Modifier.weight(1f)) {
                            Text("REFRESH")
                        }
                        OutlinedButton(onClick = onDiscoverCli, modifier = Modifier.weight(1f)) {
                            Text("AUTO-FIND CLI")
                        }
                        OutlinedButton(onClick = onToggleLed, modifier = Modifier.weight(1f)) {
                            Text(if (state.ledOn) "LED: ON" else "LED: OFF")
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
                    Text("External Camera & AI Flashlight", style = MaterialTheme.typography.titleSmall)
                    Text(
                        text = if (state.cameraGranted) {
                            "Mount phone outside/above so AI sees full arm + workspace."
                        } else {
                            "Grant camera access for external vision & lighting control."
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (!state.cameraGranted) {
                            OutlinedButton(onClick = onRequestCamera, modifier = Modifier.weight(1f)) {
                                Text("GRANT CAMERA")
                            }
                        }
                        Button(
                            onClick = onToggleTorch,
                            modifier = Modifier.weight(1f),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = if (state.torchOn) {
                                    MaterialTheme.colorScheme.tertiary
                                } else {
                                    MaterialTheme.colorScheme.primary
                                },
                            ),
                        ) {
                            Text(if (state.torchOn) "FLASHLIGHT: ON" else "FLASHLIGHT: OFF")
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
                        OutlinedButton(onClick = onSweepTest, modifier = Modifier.weight(1f)) { Text("WIRING TEST") }
                        OutlinedButton(onClick = onHome, modifier = Modifier.weight(1f)) { Text("HOME 90°") }
                    }
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = onWaveDemo, modifier = Modifier.weight(1f)) { Text("WAVE DEMO") }
                        OutlinedButton(onClick = onDemoPickDrop, modifier = Modifier.weight(1f)) { Text("PICK & DROP") }
                    }
                    Text("Speed: ${state.speedLevel.uppercase()}", style = MaterialTheme.typography.labelMedium)
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = { onSpeedChange("slow") }, modifier = Modifier.weight(1f)) { Text("SLOW") }
                        OutlinedButton(onClick = { onSpeedChange("normal") }, modifier = Modifier.weight(1f)) { Text("NORMAL") }
                        OutlinedButton(onClick = { onSpeedChange("fast") }, modifier = Modifier.weight(1f)) { Text("FAST") }
                    }
                }
            }

            // Preemptive Interrupt & Emergency Stop
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = onInterrupt,
                    modifier = Modifier.weight(1f),
                    colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.tertiary),
                ) {
                    Text("INTERRUPT")
                }
                Button(
                    onClick = onEstopEngage,
                    modifier = Modifier.weight(1f),
                    colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error),
                ) {
                    Text("E-STOP")
                }
                OutlinedButton(onClick = onEstopClear, modifier = Modifier.weight(1f)) {
                    Text("RESUME")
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
