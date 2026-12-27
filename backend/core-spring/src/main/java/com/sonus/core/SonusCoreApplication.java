package com.sonus.core;

import com.sonus.core.config.SonusProperties;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;

@SpringBootApplication
@EnableConfigurationProperties(SonusProperties.class)
public class SonusCoreApplication {

    public static void main(String[] args) {
        SpringApplication.run(SonusCoreApplication.class, args);
    }
}
