from django.urls import path

from . import admin_api as a
from . import avatar, devices, kyc, mfa, views

urlpatterns = [
    path("register/", views.RegisterView.as_view(), name="register"),
    path("verify-email/", views.VerifyEmailView.as_view(), name="verify-email"),
    path("resend-verification/", views.ResendVerificationView.as_view(), name="resend-verification"),
    path("login/", views.LoginView.as_view(), name="login"),
    path("login/otp/", mfa.LoginOtp.as_view(), name="login-otp"),
    path("mfa/", mfa.MfaStatus.as_view()),
    path("mfa/setup/", mfa.MfaSetup.as_view()),
    path("mfa/confirm/", mfa.MfaConfirm.as_view()),
    path("mfa/disable/", mfa.MfaDisable.as_view()),
    path("refresh/", views.RefreshView.as_view(), name="refresh"),
    path("logout/", views.LogoutView.as_view(), name="logout"),
    path("me/", views.MeView.as_view(), name="me"),
    path("me/avatar/", avatar.AvatarUpload.as_view(), name="avatar-upload"),
    path("password/", views.PasswordChangeView.as_view(), name="password-change"),
    path("password-reset/", views.PasswordResetRequestView.as_view(), name="password-reset"),
    path("password-reset/confirm/", views.PasswordResetConfirmView.as_view(), name="password-reset-confirm"),
    path("logout-all/", views.LogoutAllView.as_view(), name="logout-all"),
    path("devices/", devices.DeviceList.as_view(), name="devices"),
    path("devices/<uuid:pk>/", devices.DeviceDetail.as_view(), name="device-detail"),
    path("kyc/", kyc.KycView.as_view(), name="kyc"),
]

admin_urlpatterns = [
    path("overview/", a.Overview.as_view()),
    path("users/", a.Users.as_view()),
    path("users/<str:pk>/status/", a.UserStatus.as_view()),
    path("users/<str:pk>/resend-verification/", a.UserResend.as_view()),
    path("activity/", a.Activity.as_view()),
    path("audit/", a.Audit.as_view()),
    path("categories/", a.SystemCategories.as_view()),
    path("categories/<str:pk>/", a.SystemCategoryDetail.as_view()),
    path("config/", a.Config.as_view()),
    path("ai/", a.AIStats.as_view()),
    path("kyc/", a.KycList.as_view()),
    path("kyc/<str:pk>/doc/<str:kind>/", a.KycDocumentImage.as_view()),
    path("kyc/<str:pk>/decision/", a.KycDecision.as_view()),
    path("users/<str:pk>/password-reset/", a.UserPasswordReset.as_view()),
    path("users/<str:pk>/message/", a.UserMessage.as_view()),
    path("referrals/", a.Referrals.as_view()),
    path("referrals/<str:pk>/", a.ReferralDecision.as_view()),
    path("notifications/", a.AdminNotifications.as_view()),
]
