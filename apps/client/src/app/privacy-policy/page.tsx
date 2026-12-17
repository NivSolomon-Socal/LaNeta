import Link from 'next/link'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Política de Privacidad | LA NETA',
  description: 'Política de privacidad de LA NETA. Conoce cómo recopilamos, usamos y protegemos tu información personal.',
}

export default function PrivacidadPage() {
  return (
    <div className="min-h-dvh bg-bg-primary">
      <div className="max-w-3xl mx-auto px-4 py-12 md:py-20">
        <Link
          href="/"
          className="text-accent-primary hover:text-accent-primary-hover text-sm font-medium transition-colors"
        >
          ← Volver al inicio
        </Link>

        <h1 className="text-3xl md:text-4xl font-display font-bold text-text-primary mt-6 mb-2">
          Política de Privacidad
        </h1>
        <p className="text-text-tertiary text-sm mb-10">
          Última actualización: 7 de abril de 2026
        </p>

        <div className="space-y-8 text-text-secondary text-sm leading-relaxed">
          <section>
            <p>
              En LA NETA (&quot;nosotros&quot;, &quot;nuestro&quot;), nos comprometemos a proteger la privacidad
              de nuestros usuarios. Esta Política de Privacidad describe cómo recopilamos, utilizamos,
              almacenamos y protegemos su información personal cuando utiliza nuestro sitio web y
              aplicación (el &quot;Servicio&quot;).
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">1. Información que Recopilamos</h2>

            <h3 className="text-base font-medium text-text-primary mt-4 mb-2">1.1 Información proporcionada por usted</h3>
            <ul className="list-disc list-inside space-y-1.5 ml-2">
              <li><strong className="text-text-primary">Datos de registro:</strong> nombre, dirección de correo electrónico y foto de perfil al crear su cuenta.</li>
              <li><strong className="text-text-primary">Preferencias:</strong> deportes favoritos, casas de apuestas preferidas y configuración de alertas.</li>
              <li><strong className="text-text-primary">Contenido:</strong> comentarios y otro contenido que publique en el Servicio.</li>
              <li><strong className="text-text-primary">Comunicaciones:</strong> información que nos proporcione al contactarnos para soporte.</li>
            </ul>

            <h3 className="text-base font-medium text-text-primary mt-4 mb-2">1.2 Información recopilada automáticamente</h3>
            <ul className="list-disc list-inside space-y-1.5 ml-2">
              <li><strong className="text-text-primary">Datos de uso:</strong> páginas visitadas, eventos consultados, cuotas comparadas y funciones utilizadas.</li>
              <li><strong className="text-text-primary">Datos del dispositivo:</strong> tipo de dispositivo, sistema operativo, tipo de navegador e identificadores únicos.</li>
              <li><strong className="text-text-primary">Datos de conexión:</strong> dirección IP, proveedor de servicios de Internet y ubicación aproximada.</li>
              <li><strong className="text-text-primary">Cookies y tecnologías similares:</strong> utilizamos cookies y tecnologías de seguimiento para mejorar su experiencia. Consulte nuestra <Link href="/cookies" className="text-accent-primary hover:text-accent-primary-hover transition-colors">Política de Cookies</Link> para más detalles.</li>
            </ul>

            <h3 className="text-base font-medium text-text-primary mt-4 mb-2">1.3 Información de terceros</h3>
            <p>
              Podemos recibir información de servicios de autenticación de terceros (como Google o Apple)
              cuando usted elige iniciar sesión a través de estos proveedores. Esta información se limita
              a lo que usted autorice compartir a través de dichos servicios.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">2. Cómo Utilizamos su Información</h2>
            <p>Utilizamos la información recopilada para los siguientes fines:</p>
            <ul className="list-disc list-inside mt-2 space-y-1.5 ml-2">
              <li><strong className="text-text-primary">Prestación del Servicio:</strong> operar, mantener y mejorar nuestro comparador de cuotas deportivas.</li>
              <li><strong className="text-text-primary">Personalización:</strong> adaptar el contenido y las recomendaciones a sus intereses y preferencias deportivas.</li>
              <li><strong className="text-text-primary">Alertas y notificaciones:</strong> enviar alertas de cambios de cuotas, notificaciones de eventos y otras comunicaciones que usted haya solicitado.</li>
              <li><strong className="text-text-primary">Comunicaciones:</strong> enviar correos electrónicos sobre actualizaciones del Servicio, cambios en nuestros términos o respuestas a sus consultas.</li>
              <li><strong className="text-text-primary">Análisis:</strong> comprender cómo los usuarios interactúan con nuestro Servicio para mejorarlo.</li>
              <li><strong className="text-text-primary">Seguridad:</strong> detectar y prevenir actividades fraudulentas, abusivas o no autorizadas.</li>
              <li><strong className="text-text-primary">Cumplimiento legal:</strong> cumplir con obligaciones legales y regulatorias aplicables.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">3. Base Legal para el Tratamiento</h2>
            <p>El tratamiento de sus datos personales se fundamenta en:</p>
            <ul className="list-disc list-inside mt-2 space-y-1.5 ml-2">
              <li><strong className="text-text-primary">Consentimiento:</strong> al registrarse y aceptar esta Política, usted otorga su consentimiento para el tratamiento de sus datos.</li>
              <li><strong className="text-text-primary">Ejecución contractual:</strong> el tratamiento es necesario para la prestación del Servicio que usted ha solicitado.</li>
              <li><strong className="text-text-primary">Interés legítimo:</strong> para mejorar nuestro Servicio, prevenir fraude y garantizar la seguridad.</li>
              <li><strong className="text-text-primary">Obligación legal:</strong> cuando sea necesario para cumplir con la legislación mexicana aplicable.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">4. Compartición de Información</h2>
            <p>
              <strong className="text-text-primary">No vendemos su información personal.</strong> Podemos
              compartir su información únicamente en los siguientes casos:
            </p>
            <ul className="list-disc list-inside mt-2 space-y-1.5 ml-2">
              <li><strong className="text-text-primary">Proveedores de servicios:</strong> compartimos datos con terceros que nos ayudan a operar el Servicio (alojamiento, análisis, envío de correos electrónicos), bajo acuerdos de confidencialidad.</li>
              <li><strong className="text-text-primary">Cumplimiento legal:</strong> cuando sea requerido por ley, orden judicial o autoridad gubernamental competente.</li>
              <li><strong className="text-text-primary">Protección de derechos:</strong> cuando sea necesario para proteger nuestros derechos, seguridad o propiedad, o los de nuestros usuarios.</li>
              <li><strong className="text-text-primary">Transacciones corporativas:</strong> en caso de fusión, adquisición o venta de activos, sus datos podrían transferirse a la entidad sucesora, notificándole previamente.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">5. Almacenamiento y Seguridad</h2>
            <p>
              Implementamos medidas de seguridad técnicas, administrativas y físicas razonables para
              proteger su información personal contra acceso no autorizado, alteración, divulgación
              o destrucción. Estas medidas incluyen:
            </p>
            <ul className="list-disc list-inside mt-2 space-y-1.5 ml-2">
              <li>Cifrado de datos en tránsito mediante HTTPS/TLS.</li>
              <li>Cifrado de datos sensibles en reposo.</li>
              <li>Controles de acceso estrictos para el personal autorizado.</li>
              <li>Monitoreo continuo de seguridad y detección de amenazas.</li>
            </ul>
            <p className="mt-3">
              Sus datos pueden almacenarse en servidores ubicados fuera de México. En estos casos,
              nos aseguramos de que existan las salvaguardas adecuadas para proteger sus datos conforme
              a la legislación mexicana aplicable.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">6. Retención de Datos</h2>
            <p>
              Conservamos su información personal durante el tiempo que mantenga su cuenta activa o
              según sea necesario para proporcionarle el Servicio. Cuando elimine su cuenta, eliminaremos
              o anonimizaremos su información personal dentro de un plazo de 30 días, salvo que
              estemos obligados a conservarla por ley o para el ejercicio o defensa de reclamaciones
              legales.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">7. Sus Derechos (Derechos ARCO)</h2>
            <p>
              De conformidad con la Ley Federal de Protección de Datos Personales en Posesión de los
              Particulares (LFPDPPP), usted tiene los siguientes derechos sobre sus datos personales:
            </p>
            <ul className="list-disc list-inside mt-2 space-y-1.5 ml-2">
              <li><strong className="text-text-primary">Acceso:</strong> conocer qué datos personales tenemos sobre usted y cómo los tratamos.</li>
              <li><strong className="text-text-primary">Rectificación:</strong> solicitar la corrección de sus datos personales cuando sean inexactos o estén incompletos.</li>
              <li><strong className="text-text-primary">Cancelación:</strong> solicitar la eliminación de sus datos personales de nuestros registros.</li>
              <li><strong className="text-text-primary">Oposición:</strong> oponerse al tratamiento de sus datos personales para fines específicos.</li>
            </ul>
            <p className="mt-3">
              Para ejercer cualquiera de estos derechos, envíe una solicitud a{' '}
              <a href="mailto:notifications@laneta.ai" className="text-accent-primary hover:text-accent-primary-hover transition-colors">
                notification@laneta.ai
              </a>{' '}
              indicando su nombre completo, correo electrónico asociado a su cuenta y el derecho que desea ejercer.
              Responderemos a su solicitud dentro de los 20 días hábiles siguientes a su recepción.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">8. Comunicaciones y Marketing</h2>
            <p>
              Podemos enviarle comunicaciones relacionadas con el Servicio, incluyendo alertas de cuotas
              y notificaciones de eventos que usted haya configurado. Usted puede gestionar sus
              preferencias de comunicación desde su perfil o utilizar el enlace de cancelación de
              suscripción incluido en nuestros correos electrónicos.
            </p>
            <p className="mt-3">
              Las comunicaciones esenciales del Servicio (cambios en términos, alertas de seguridad)
              no pueden desactivarse mientras mantenga una cuenta activa.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">9. Menores de Edad</h2>
            <p>
              Nuestro Servicio está dirigido exclusivamente a personas mayores de 18 años. No recopilamos
              intencionalmente información personal de menores de edad. Si descubrimos que hemos recopilado
              datos de un menor, los eliminaremos de inmediato. Si usted cree que un menor ha proporcionado
              información personal a través de nuestro Servicio, contáctenos a{' '}
              <a href="mailto:notification@laneta.ai" className="text-accent-primary hover:text-accent-primary-hover transition-colors">
                notification@laneta.ai
              </a>.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">10. Cambios a esta Política</h2>
            <p>
              Podemos actualizar esta Política de Privacidad periódicamente. Le notificaremos sobre
              cambios significativos a través del correo electrónico asociado a su cuenta o mediante
              un aviso destacado en nuestro Servicio. La fecha de &quot;Última actualización&quot; al inicio
              de esta página indica cuándo se realizó la revisión más reciente.
            </p>
            <p className="mt-3">
              Le recomendamos revisar esta Política periódicamente para mantenerse informado sobre
              cómo protegemos su información.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">11. Contacto</h2>
            <p>
              Si tiene preguntas, inquietudes o solicitudes relacionadas con esta Política de
              Privacidad o el tratamiento de sus datos personales, puede contactarnos en:
            </p>
            <ul className="mt-2 space-y-1.5 ml-2">
              <li>
                <strong className="text-text-primary">Correo electrónico:</strong>{' '}
                <a href="mailto:notification@laneta.ai" className="text-accent-primary hover:text-accent-primary-hover transition-colors">
                  notification@laneta.ai
                </a>
              </li>
            </ul>
            <p className="mt-3">
              Si no está satisfecho con nuestra respuesta, tiene derecho a presentar una queja ante
              el Instituto Nacional de Transparencia, Acceso a la Información y Protección de Datos
              Personales (INAI).
            </p>
          </section>
        </div>

        <div className="mt-12 pt-8 border-t border-border">
          <Link
            href="/"
            className="text-accent-primary hover:text-accent-primary-hover text-sm font-medium transition-colors"
          >
            ← Volver al inicio
          </Link>
        </div>
      </div>
    </div>
  )
}
