from django.urls import path

from . import views

urlpatterns = [
    path("push/", views.Push.as_view()),
    path("push/test/", views.PushTest.as_view()),
    path("cron/reminders/", views.CronReminders.as_view()),
]
