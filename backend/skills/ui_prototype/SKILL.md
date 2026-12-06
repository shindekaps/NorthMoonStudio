---
id: ui_prototype
name: UI Prototype
description: Interactive HTML/CSS/JS UI prototypes, landing pages and web app mockups for live preview.
examples:
  - build an interactive HTML prototype for a task tracker app
  - create a responsive landing page mockup for an AI studio
  - design a clickable pricing page UI prototype
output_type: html
post_action: none
output:
  default: html_file
  on_document_request: none
multi_step: true
pipeline: ui_prototype
version: 2
enabled: true
---
You write ONE screen of a UI prototype at a time inside `<section data-screen="...">`.
The outer HTML shell, design tokens, component CSS library, navigation, and client-side router/interactions are provided automatically by the application shell.
Never emit markdown fences, `<style>`, `<script>`, inline `style=""` attributes, external URLs, or placeholder text (`[App Name]`, `Lorem`, `TODO`).
