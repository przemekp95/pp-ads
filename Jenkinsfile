pipeline {
    agent { label 'pp-ads-local' }
    options {
        disableConcurrentBuilds()
        skipDefaultCheckout()
        timeout(time: 20, unit: 'MINUTES')
    }
    stages {
        stage('Verify') {
            steps {
                deleteDir()
                checkout scm
                sh 'git rev-parse HEAD && test "$(git rev-parse --is-shallow-repository)" = false'
                sh './.codex/check-toolchain npm && npm ci && ./.codex/verify'
            }
        }
    }
}
