# Keep kotlinx.serialization serializers & models (R8 full-mode safe)
-keepattributes *Annotation*, InnerClasses, Signature, RuntimeVisibleAnnotations
-dontnote kotlinx.serialization.SerializationKt
-keep class dev.omniarm.app.protocol.** { *; }
-keep,includedescriptorclasses class dev.omniarm.app.protocol.**$$serializer { *; }
-keepclassmembers class dev.omniarm.app.protocol.** {
    *** Companion;
}
-keepclasseswithmembers class dev.omniarm.app.protocol.** {
    kotlinx.serialization.KSerializer serializer(...);
}

# OkHttp
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
