from django.contrib.auth import password_validation
from rest_framework import serializers

from .models import User, normalize_email


class RegisterSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=120, trim_whitespace=True)
    email = serializers.EmailField(max_length=254)
    password = serializers.CharField(write_only=True, max_length=128, trim_whitespace=False, style={"input_type": "password"})
    ref = serializers.CharField(max_length=16, required=False, allow_blank=True)  # code de parrainage, facultatif
    lang = serializers.ChoiceField(choices=["fr", "en"], required=False, default="fr")  # page d'inscription utilisée

    def validate_email(self, value):
        return normalize_email(value)

    def validate_name(self, value):
        if not value.strip():
            raise serializers.ValidationError("Indiquez votre nom.")
        if any(ch in value for ch in "<>\x00"):
            raise serializers.ValidationError("Le nom contient des caractères non autorisés.")
        return value.strip()

    def validate(self, attrs):
        # Le mot de passe est jugé avec le nom et l'e-mail : « jean2026 » refusé pour Jean.
        candidate = User(email=attrs["email"], name=attrs["name"])
        try:
            password_validation.validate_password(attrs["password"], user=candidate)
        except Exception as e:
            raise serializers.ValidationError({"password": list(getattr(e, "messages", [str(e)]))})
        return attrs


class EmailSerializer(serializers.Serializer):
    email = serializers.EmailField(max_length=254)

    def validate_email(self, value):
        return normalize_email(value)


class TokenSerializer(serializers.Serializer):
    token = serializers.CharField(min_length=20, max_length=128)


class LoginSerializer(serializers.Serializer):
    email = serializers.EmailField(max_length=254)
    password = serializers.CharField(max_length=128, trim_whitespace=False)

    def validate_email(self, value):
        return normalize_email(value)


class UserSerializer(serializers.ModelSerializer):
    """Seuls le nom, la devise, le thème et le rappel sont modifiables : impossible de se donner is_staff
    ou de changer d'e-mail par ici."""

    avatar = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ["id", "email", "name", "currency", "theme", "language", "remind_entry", "is_email_verified", "is_staff", "date_joined", "avatar"]
        read_only_fields = ["id", "email", "is_email_verified", "is_staff", "date_joined", "avatar"]

    def get_avatar(self, obj):
        a = getattr(obj, "avatar", None)
        return f"/api/v1/avatars/{a.id}/" if a else None

    def validate_name(self, value):
        value = value.strip()
        if not value or any(ch in value for ch in "<>\x00"):
            raise serializers.ValidationError("Nom invalide.")
        return value
