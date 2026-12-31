package dev.omnipilot.app.ui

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
import androidx.compose.ui.unit.dp
import dev.omnipilot.app.BuildConfig

data class ArmUiState(
    val esp32Url: String = "http://192.168.4.1",
    val base: Float = 90f,
    val shoulder: Float = 90f,
    val elbow: Float = 90f,
    val claw: Float = 90f,
    val cameraGranted: Boolean = false,
    val estop: Boolean = false,
    val statusText: String = "Ready — connect phone to OmniArm-AP",
)

@Composable
fun OmniArmHomeScreen(
    state: ArmUiState,
    onUrlChange: (String) -> Unit,
    onJointChange: (joint: String, value: Float) -> Unit,
    onRequestCamera: () -> Unit,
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
                        text = "4-DOF Robotic Arm + External Camera",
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

            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("ESP32 Controller Endpoint", style = MaterialTheme.typography.titleSmall)
                    OutlinedTextField(
                        value = state.esp32Url,
                        onValueChange = onUrlChange,
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = true,
                        label = { Text("AP URL (default http://192.168.4.1)") },
                    )
                    Text(
                        text = state.statusText,
                        style = MaterialTheme.typography.bodySmall,
                        color = if (state.estop) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }

            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("External Camera (Overhead Eye)", style = MaterialTheme.typography.titleSmall)
                    Text(
                        text = if (state.cameraGranted) {
                            "Camera permission granted — mount phone outside to see full arm."
                        } else {
                            "Grant camera access so AI agents can visually observe the arm."
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    if (!state.cameraGranted) {
                        OutlinedButton(onClick = onRequestCamera) {
                            Text("Grant Camera Permission")
                        }
                    }
                }
            }

            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("Joint Controls (SG92R 180° — Soft Clamped)", style = MaterialTheme.typography.titleSmall)
                    JointSlider("BASE (D18)", state.base, 10f..170f) { onJointChange("base", it) }
                    JointSlider("SHOULDER (D19)", state.shoulder, 20f..160f) { onJointChange("shoulder", it) }
                    JointSlider("ELBOW (D23)", state.elbow, 20f..160f) { onJointChange("elbow", it) }
                    JointSlider("CLAW (D25)", state.claw, 35f..135f) { onJointChange("claw", it) }
                }
            }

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
            }

            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = onEstopClear, modifier = Modifier.weight(1f)) {
                    Text("RESUME")
                }
                OutlinedButton(onClick = onHome, modifier = Modifier.weight(1f)) {
                    Text("HOME 90°")
                }
                OutlinedButton(onClick = onDemoPickDrop, modifier = Modifier.weight(1f)) {
                    Text("DEMO")
                }
            }

            Spacer(modifier = Modifier.height(12.dp))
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
