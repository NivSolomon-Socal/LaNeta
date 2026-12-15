import Link from 'next/link'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Términos de Uso | LA NETA',
  description: 'Términos y condiciones de uso de LA NETA, el comparador de cuotas deportivas #1 de México.',
}

export default function TerminosPage() {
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
          Términos de Uso
        </h1>
        <p className="text-text-tertiary text-sm mb-10">
          Última actualización: 7 de abril de 2026
        </p>

        <div className="space-y-8 text-text-secondary text-sm leading-relaxed">
          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">1. Aceptación de los Términos</h2>
            <p>
              Al acceder y utilizar el sitio web y la aplicación de LA NETA (en adelante, el &quot;Servicio&quot;),
              operado por LA NETA (&quot;nosotros&quot;, &quot;nuestro&quot;), usted acepta quedar vinculado por estos
              Términos de Uso. Si no está de acuerdo con alguna parte de estos términos, no deberá utilizar
              nuestro Servicio.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">2. Descripción del Servicio</h2>
            <p>
              LA NETA es una plataforma de comparación de cuotas deportivas que recopila y muestra información
              de cuotas de diversos proveedores de apuestas deportivas autorizados en México. Nuestro Servicio
              tiene como finalidad proporcionar información comparativa para que los usuarios puedan tomar
              decisiones informadas.
            </p>
            <p className="mt-3">
              <strong className="text-text-primary">LA NETA no es una casa de apuestas.</strong> No aceptamos
              apuestas, no procesamos transacciones de juego y no operamos como un operador de juegos de azar.
              Somos exclusivamente un servicio de información y comparación.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">3. Elegibilidad</h2>
            <p>
              Para utilizar nuestro Servicio, usted debe:
            </p>
            <ul className="list-disc list-inside mt-2 space-y-1.5 ml-2">
              <li>Ser mayor de 18 años de edad.</li>
              <li>Residir en un territorio donde el acceso a información sobre apuestas deportivas sea legal.</li>
              <li>No haber sido previamente suspendido o eliminado de nuestro Servicio.</li>
            </ul>
            <p className="mt-3">
              Al registrarse, usted declara y garantiza que cumple con todos los requisitos de elegibilidad
              anteriores.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">4. Cuentas de Usuario</h2>
            <p>
              Al crear una cuenta en LA NETA, usted se compromete a:
            </p>
            <ul className="list-disc list-inside mt-2 space-y-1.5 ml-2">
              <li>Proporcionar información veraz, precisa y actualizada.</li>
              <li>Mantener la confidencialidad de sus credenciales de acceso.</li>
              <li>Notificarnos de inmediato sobre cualquier uso no autorizado de su cuenta.</li>
              <li>No crear más de una cuenta por persona.</li>
            </ul>
            <p className="mt-3">
              Usted es responsable de todas las actividades que ocurran bajo su cuenta. Nos reservamos
              el derecho de suspender o cancelar cuentas que violen estos Términos.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">5. Uso Aceptable</h2>
            <p>
              Al utilizar nuestro Servicio, usted se compromete a no:
            </p>
            <ul className="list-disc list-inside mt-2 space-y-1.5 ml-2">
              <li>Utilizar el Servicio para fines ilegales o no autorizados.</li>
              <li>Intentar acceder a áreas restringidas del sistema sin autorización.</li>
              <li>Realizar scraping, minería de datos o extracción automatizada de contenido sin nuestro consentimiento previo por escrito.</li>
              <li>Interferir con el funcionamiento normal del Servicio o su infraestructura.</li>
              <li>Hacerse pasar por otra persona o entidad.</li>
              <li>Publicar contenido ofensivo, difamatorio, obsceno o que incite al odio en comentarios u otras funciones comunitarias.</li>
              <li>Utilizar el Servicio para promover casas de apuestas no autorizadas en México.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">6. Información de Cuotas y Precisión</h2>
            <p>
              Hacemos nuestro mejor esfuerzo para mostrar cuotas precisas y actualizadas. Sin embargo:
            </p>
            <ul className="list-disc list-inside mt-2 space-y-1.5 ml-2">
              <li>Las cuotas pueden cambiar en tiempo real y pueden diferir de las mostradas en nuestro Servicio al momento de realizar una apuesta en el sitio del proveedor.</li>
              <li>No garantizamos la exactitud, integridad o actualidad de la información presentada.</li>
              <li>Las cuotas y la disponibilidad de mercados están sujetas a los términos y condiciones de cada casa de apuestas.</li>
              <li>LA NETA no se responsabiliza por decisiones de apuesta basadas en la información de nuestro Servicio.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">7. Propiedad Intelectual</h2>
            <p>
              Todo el contenido del Servicio, incluyendo pero no limitado a textos, gráficos, logotipos,
              íconos, imágenes, software y código fuente, es propiedad de LA NETA o de sus respectivos
              titulares y está protegido por las leyes de propiedad intelectual aplicables.
            </p>
            <p className="mt-3">
              Los logotipos y marcas comerciales de las casas de apuestas mostradas en nuestro Servicio
              son propiedad de sus respectivos titulares y se utilizan únicamente con fines informativos
              y de identificación.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">8. Contenido del Usuario</h2>
            <p>
              Al publicar comentarios u otro contenido en nuestro Servicio, usted:
            </p>
            <ul className="list-disc list-inside mt-2 space-y-1.5 ml-2">
              <li>Nos otorga una licencia no exclusiva, mundial y libre de regalías para usar, mostrar y distribuir dicho contenido dentro del Servicio.</li>
              <li>Declara que tiene los derechos necesarios para publicar dicho contenido.</li>
              <li>Acepta que podemos moderar o eliminar contenido que viole estos Términos.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">9. Enlaces a Terceros</h2>
            <p>
              Nuestro Servicio contiene enlaces a sitios web de casas de apuestas y otros terceros.
              Estos enlaces se proporcionan únicamente para su conveniencia. No controlamos ni somos
              responsables del contenido, políticas de privacidad o prácticas de sitios de terceros.
              Le recomendamos revisar los términos y condiciones de cada casa de apuestas antes de
              registrarse o realizar cualquier transacción.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">10. Juego Responsable</h2>
            <p>
              LA NETA promueve activamente el juego responsable. Le recordamos que:
            </p>
            <ul className="list-disc list-inside mt-2 space-y-1.5 ml-2">
              <li>Las apuestas deportivas conllevan riesgo de pérdida económica.</li>
              <li>Nunca apueste más de lo que pueda permitirse perder.</li>
              <li>Si cree que tiene un problema con el juego, busque ayuda profesional.</li>
              <li>Las apuestas deportivas están destinadas exclusivamente a mayores de 18 años.</li>
            </ul>
            <p className="mt-3">
              Nos reservamos el derecho de limitar o restringir el acceso a usuarios que muestren
              patrones de uso que puedan indicar problemas con el juego.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">11. Limitación de Responsabilidad</h2>
            <p>
              En la máxima medida permitida por la ley aplicable, LA NETA no será responsable por:
            </p>
            <ul className="list-disc list-inside mt-2 space-y-1.5 ml-2">
              <li>Pérdidas económicas derivadas de apuestas realizadas en sitios de terceros.</li>
              <li>Inexactitudes o errores en las cuotas o información mostrada.</li>
              <li>Interrupciones del Servicio, ya sean planificadas o no.</li>
              <li>Daños indirectos, incidentales, especiales o consecuentes que surjan del uso del Servicio.</li>
            </ul>
            <p className="mt-3">
              El Servicio se proporciona &quot;tal cual&quot; y &quot;según disponibilidad&quot;, sin garantías
              de ningún tipo, ya sean expresas o implícitas.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">12. Indemnización</h2>
            <p>
              Usted acepta indemnizar y mantener indemne a LA NETA, sus directores, empleados y agentes,
              frente a cualquier reclamación, daño, pérdida o gasto (incluidos honorarios de abogados)
              que surja de su uso del Servicio o de la violación de estos Términos.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">13. Modificaciones</h2>
            <p>
              Nos reservamos el derecho de modificar estos Términos en cualquier momento. Los cambios
              entrarán en vigor al momento de su publicación en el Servicio. El uso continuado del
              Servicio después de la publicación de los cambios constituirá su aceptación de los
              Términos modificados. Le notificaremos sobre cambios significativos a través del correo
              electrónico asociado a su cuenta.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">14. Terminación</h2>
            <p>
              Podemos suspender o terminar su acceso al Servicio en cualquier momento, con o sin causa,
              con o sin previo aviso. Usted puede dejar de utilizar el Servicio en cualquier momento.
              Las disposiciones de estos Términos que por su naturaleza deban sobrevivir a la terminación,
              sobrevivirán (incluyendo, sin limitación, las secciones de propiedad intelectual, limitación
              de responsabilidad e indemnización).
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">15. Ley Aplicable y Jurisdicción</h2>
            <p>
              Estos Términos se regirán e interpretarán de conformidad con las leyes de los Estados
              Unidos Mexicanos. Cualquier controversia que surja en relación con estos Términos será
              sometida a la jurisdicción de los tribunales competentes de la Ciudad de México,
              renunciando las partes a cualquier otro fuero que pudiera corresponderles por razón
              de su domicilio presente o futuro.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-text-primary mb-3">16. Contacto</h2>
            <p>
              Si tiene preguntas sobre estos Términos de Uso, puede contactarnos en:
            </p>
            <ul className="mt-2 space-y-1.5 ml-2">
              <li>
                <strong className="text-text-primary">Correo electrónico:</strong>{' '}
                <a href="mailto:notifications@laneta.ai" className="text-accent-primary hover:text-accent-primary-hover transition-colors">
                  notifications@laneta.ai
                </a>
              </li>
            </ul>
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
