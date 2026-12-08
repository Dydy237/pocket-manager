from django.urls import path

from . import views

urlpatterns = [
    path("support/", views.Tickets.as_view()),
    path("support/<str:pk>/", views.TicketReply.as_view()),
    path("admin/support/", views.AdminTickets.as_view()),
    path("admin/support/<str:pk>/", views.AdminTicketReply.as_view()),
]
