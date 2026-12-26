# GeckoView references optional Play Services WebAuthn. The shell deliberately excludes
# play-services-fido and does not use its tasks. Leave unrelated missing classes fatal.
-dontwarn com.google.android.gms.fido.**
-dontwarn com.google.android.gms.tasks.OnFailureListener
-dontwarn com.google.android.gms.tasks.OnSuccessListener
-dontwarn com.google.android.gms.tasks.Task
# Compile-time nullness annotations in dependencies.
-dontwarn org.checkerframework.checker.nullness.qual.EnsuresNonNull
-dontwarn org.checkerframework.checker.nullness.qual.EnsuresNonNullIf
-dontwarn org.checkerframework.checker.nullness.qual.RequiresNonNull
