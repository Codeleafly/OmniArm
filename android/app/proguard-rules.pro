# Keep kotlinx.serialization serializers & models
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.SerializationKt
-keep,includedescriptorclasses class dev.omniarm.app.protocol.**$$serializer { *; }
-keepclassmembers class dev.omniarm.app.protocol.** {
    *** Companion;
}
-keepclasseswithmembers class dev.omniarm.app.protocol.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class dev.omniarm.app.files.**$$serializer { *; }
-keepclassmembers class dev.omniarm.app.files.** {
    *** Companion;
}
-keepclasseswithmembers class dev.omniarm.app.files.** {
    kotlinx.serialization.KSerializer serializer(...);
}

# OkHttp
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
