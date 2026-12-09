from django.contrib import admin

from .models import Classroom, Student


class StudentInline(admin.TabularInline):
    model = Student
    extra = 0


@admin.register(Classroom)
class ClassroomAdmin(admin.ModelAdmin):
    list_display = ["code", "room", "started_at"]
    inlines = [StudentInline]
