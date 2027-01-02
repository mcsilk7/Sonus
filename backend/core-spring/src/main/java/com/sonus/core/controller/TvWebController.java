package com.sonus.core.controller;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/**
 * Serves the Sonus Web-TV SPA (Samsung Tizen, LG webOS, Smart TV browsers) under `/tv`
 * and the QR-code phone activation page under `/tv/activate`.
 */
@Controller
public class TvWebController {

    @GetMapping({"/tv", "/tv/", "/tv/activate"})
    public String forwardTvApp() {
        return "forward:/tv/index.html";
    }
}
