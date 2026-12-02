from django.contrib import admin

from .models import SecurityEvent, User


@admin.register(User)
class UserAdmin(admin.ModelAdmin):
    list_display = ["email", "name", "is_email_verified", "is_active", "date_joined"]
    search_fields = ["email"]
    readonly_fields = ["id", "password", "date_joined", "last_login", "email_verified_at"]
    exclude = ["user_permissions", "groups"]


@admin.register(SecurityEvent)
class SecurityEventAdmin(admin.ModelAdmin):
    list_display = ["at", "kind", "user", "ip"]
    list_filter = ["kind"]

    def has_change_permission(self, request, obj=None):  # le journal ne se modifie pas
        return False

    def has_delete_permission(self, request, obj=None):
        return False
