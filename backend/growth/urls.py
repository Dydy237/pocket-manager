from django.urls import path

from . import views

urlpatterns = [
    path("t/", views.Track.as_view()),
    path("admin/growth/", views.Growth.as_view()),
    path("admin/growth/export/", views.GrowthExport.as_view()),
]
