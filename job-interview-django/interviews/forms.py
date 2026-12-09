from django import forms


class SignInForm(forms.Form):
    name = forms.CharField(label="Your name", max_length=60)
    passcode = forms.CharField(label="Interviewer passcode", widget=forms.PasswordInput(attrs={"autocomplete": "current-password"}), max_length=200)


class InterviewForm(forms.Form):
    candidate_name = forms.CharField(label="Candidate", max_length=80)
    position = forms.CharField(label="Position", max_length=80)
